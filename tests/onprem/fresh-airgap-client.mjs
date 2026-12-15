import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";

const input = JSON.parse(process.argv[2]);
const origin = process.env.APP_ORIGIN;
const application = input.application ?? `http://${hostname()}:3000`;
const email = "airgap-admin@example.test";
const file = Buffer.from([0, 1, 254, 255]);

async function request(path, status, body, cookie, method = body === undefined ? "GET" : "POST") {
  const response = await fetch(application + path, {
    method,
    headers: { Origin: origin, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, status, path);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(response.headers.get("x-powered-by"), null);
  return { data: await response.json(), cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

function totp(secret, offset = 0) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map(character => alphabet.indexOf(character).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(byte => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const hash = createHmac("sha1", key).update(counter).digest();
  const value = hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, "0");
}

async function enrollInvitedUser(inviteLink, email, displayName) {
  const token = new URLSearchParams(new URL(inviteLink).hash.slice(1)).get("token");
  assert.ok(token);
  const credentials = { email, password: input.password };
  const invitation = { token, password: credentials.password, displayName };
  await request("/api/organization-invitations/accept", 201, invitation);
  await request("/api/organization-invitations/accept", 400, invitation);
  const signedIn = await request("/api/auth/login", 200, credentials);
  const { data: setup } = await request("/api/auth/mfa/setup", 200, { password: credentials.password }, signedIn.cookie);
  await request("/api/auth/mfa/verify", 200, { code: totp(setup.secret) }, signedIn.cookie);
  const enrolled = await request("/api/auth/login", 200, { ...credentials, mfaCode: totp(setup.secret, 1) });
  assert.equal(enrolled.data.user.mfaEnabled, true);
  return { cookie: enrolled.cookie, id: enrolled.data.user.id };
}

async function inviteOperator(adminCookie) {
  const employeeEmail = "airgap-operator@example.test";
  const { data: invite } = await request("/api/organizations/invitations", 201,
    { email: employeeEmail, role: "operator" }, adminCookie);
  return enrollInvitedUser(invite.inviteLink, employeeEmail, "Offline QA operator");
}

async function completeCustomerAndService(adminCookie, operatorCookie, customerPath, equipment) {
  const opportunityFields = { title: "Offline service opportunity", estimated_value: "40.00", currency: "USD" };
  const { data: opportunity } = await request(customerPath, 200, {
    action: "opportunity", stage: "proposal", ...opportunityFields,
  }, operatorCookie, "PATCH");
  const quoteChange = (status, cookie, body) => request(customerPath, status, { action: "quote", ...body }, cookie, "PATCH");
  const proposal = {
    title: "Offline service proposal", currency: "USD", valid_until: "2099-12-31",
    notes: "Internal cost calculation",
    portal_terms: "Synthetic customer-facing repair terms",
    lines: [{ description: "Fixture service", quantity: "3", unit_price: "19.95", discount_percent: "10" }],
  };
  const { data: quote } = await quoteChange(200, operatorCookie,
    { quote_action: "create", quote_number: "AIRGAP-QUOTE", opportunity_id: opportunity.id, ...proposal });
  await quoteChange(200, operatorCookie, {
    ...proposal, quote_action: "revise", id: quote.id, revision: 1,
    lines: [{ ...proposal.lines[0], quantity: "2" }],
  });
  const quoteRevision = { id: quote.id, revision: 2 };
  await quoteChange(403, operatorCookie, { ...quoteRevision, quote_action: "approve" });
  await quoteChange(200, adminCookie, { ...quoteRevision, quote_action: "approve" });
  const portalEmail = "airgap-customer@example.test";
  const { data: portalInvite } = await request(customerPath, 201,
    { action: "portal_invite", email: portalEmail }, adminCookie, "PATCH");
  const { cookie: portalCookie } = await enrollInvitedUser(portalInvite.inviteLink, portalEmail, "Offline QA customer");
  const quotePath = "/api/customer-portal/quotes";
  const { data: unpublished } = await request(quotePath, 200, undefined, portalCookie);
  assert.deepEqual(unpublished.quotes, []);
  await quoteChange(200, adminCookie, { ...quoteRevision, quote_action: "publish_portal" });
  const { data: quotePage } = await request(quotePath, 200, undefined, portalCookie);
  assert.deepEqual(quotePage.quotes.map(entry => [entry.id,entry.revision,entry.total]), [[quote.id,2,"35.91"]]);
  assert.equal(quotePage.quotes[0].terms,proposal.portal_terms);
  assert.doesNotMatch(JSON.stringify(quotePage), /Internal cost calculation/);
  const selection = { quoteId: quote.id, revision: 2, outcome: "accepted" };
  await request(quotePath,404,{ ...selection,revision:1 },portalCookie);
  const { data: decision } = await request(quotePath,200,selection,portalCookie);
  const { data: repeatedDecision } = await request(quotePath,200,selection,portalCookie);
  assert.deepEqual(repeatedDecision,decision);
  await request(customerPath, 200, {
    action: "opportunity", id: opportunity.id, version: 1, stage: "won", ...opportunityFields,
  }, operatorCookie, "PATCH");
  const projectConversion = {
    ...quoteRevision, quote_action: "convert", project_code: "AIRGAP-QUOTE-PROJECT", project_name: "Offline quote project",
  };
  const { data: converted } = await quoteChange(200, adminCookie, projectConversion);
  const { data: replayed } = await quoteChange(200, adminCookie, projectConversion);
  assert.equal(converted.projectId, replayed.projectId);
  const { data: service } = await quoteChange(200, adminCookie, {
    ...quoteRevision, quote_action: "convert_service", asset_id: equipment.id,
  });
  const finishService = async id => {
    for (const status of ["scheduled", "in_progress", "completed", "closed"]) {
      const transition = { updateType: "status", status, notes: "Synthetic offline acceptance fixture", idempotencyKey: `airgap-${status}` };
      const { data: saved } = await request(`/api/operations/service/${id}/updates`, 201, transition, operatorCookie);
      const { data: replay } = await request(`/api/operations/service/${id}/updates`, 200, transition, operatorCookie);
      assert.deepEqual(replay, { id: saved.id, status, replayed: true });
      if (status === "in_progress") {
        const labor = {action:"record",workedOn:new Date().toISOString().slice(0,10),minutes:45,
          hourlyRate:"89.1234",currency:"USD",description:"Synthetic service inspection",idempotencyKey:"offline-service-labor"};
        const laborPath = `/api/operations/service/${id}/labor`;
        const recorded = await request(laborPath,201,labor,operatorCookie);
        assert.deepEqual((await request(laborPath,200,labor,operatorCookie)).data,{id:recorded.data.id,replayed:true});
        await request(laborPath,401,undefined,portalCookie);
      }
    }
  };
  await finishService(service.serviceJobId);

  const agreementsPath = customerPath + "/agreements";
  const { data: agreement } = await request(agreementsPath, 201, {
    action: "create", code: "AIRGAP-WARRANTY", kind: "warranty", title: "Offline equipment warranty",
    coverage: "Staff-only replacement terms", effective_on: "2025-01-01", expires_on: "2099-12-31",
    asset_ids: [equipment.id],
  }, operatorCookie, "PATCH");
  const filePath = agreementsPath + "/" + agreement.id + "/revisions/1/files";
  const uploaded = await fetch(application + filePath, {
    method: "POST",
    headers: { Origin: origin, Cookie: operatorCookie, "x-file-name": encodeURIComponent("offline-staff warranty.txt"), "x-agreement-version": "1" },
    body: "Offline agreement supporting document",
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(uploaded.status, 201, filePath);
  const attachment = await uploaded.json();
  const customerFileName = "Offline published coverage.txt";
  const customerFileContent = "Synthetic customer-visible warranty coverage";
  const uploadedCustomerFile = await fetch(application + filePath, {
    method: "POST",
    headers: { Origin: origin, Cookie: operatorCookie, "x-file-name": encodeURIComponent(customerFileName), "x-agreement-version": "2" },
    body: customerFileContent, signal: AbortSignal.timeout(10_000),
  });
  assert.equal(uploadedCustomerFile.status, 201, filePath);
  const customerAttachment = await uploadedCustomerFile.json();
  await request(agreementsPath, 200, { action: "approve", id: agreement.id, version: 3 }, adminCookie, "PATCH");
  await request(agreementsPath, 200, {
    action: "publish", id: agreement.id, version: 4, revision: 1, summary: "Published equipment coverage",
    attachment_ids: [customerAttachment.id],
  }, adminCookie, "PATCH");

  const { data: otherCustomer } = await request("/api/customers", 201, {
    code: "AIRGAP-OTHER-CUSTOMER", company_name: "Unrelated fixture customer", status: "active",
  }, adminCookie);
  const { data: otherEquipment } = await request("/api/operations/equipment", 201, {
    assetTag: "AIRGAP-OTHER-ASSET", name: "Unrelated fixture equipment", customerSite: "Unrelated fixture site",
  }, adminCookie);
  await request("/api/customers/" + otherCustomer.id, 200,
    { action: "link", resource: "equipment", id: otherEquipment.id }, adminCookie, "PATCH");
  const { data: overview } = await request("/api/customer-portal", 200, undefined, portalCookie);
  assert.deepEqual(overview.equipment.map(asset => asset.id), [equipment.id]);
  assert.deepEqual(overview.agreements.map(item => item.summary), ["Published equipment coverage"]);
  const publicationPath = "/api/customer-portal/agreements/" + agreement.id + "/publications/5/files/";
  assert.deepEqual(overview.agreements[0].documents, [{ name: customerFileName, path: publicationPath + customerAttachment.id }]);
  const shared = await fetch(application + publicationPath + customerAttachment.id,
    { headers: { Cookie: portalCookie }, signal: AbortSignal.timeout(10_000) });
  assert.equal(shared.status, 200);
  assert.equal(await shared.text(), customerFileContent);
  const hidden = await fetch(application + publicationPath + attachment.id,
    { headers: { Cookie: portalCookie }, signal: AbortSignal.timeout(10_000) });
  assert.equal(hidden.status, 404);
  assert.doesNotMatch(JSON.stringify(overview), /Staff-only replacement terms|offline-staff warranty|Unrelated fixture/);
  await request(agreementsPath + "?agreement=" + agreement.id, 401, undefined, portalCookie);
  const rejected = await fetch(application + filePath + "/" + attachment.id,
    { headers: { Cookie: portalCookie }, signal: AbortSignal.timeout(10_000) });
  assert.equal(rejected.status, 401);
  const intake = { assetId: equipment.id, title: "Offline customer service request", description: "Synthetic issue",
    idempotencyKey: "airgap-portal-service-request" };
  await request("/api/customer-portal", 404, { ...intake, assetId: otherEquipment.id }, portalCookie);
  const { data: serviceRequest } = await request("/api/customer-portal", 201, intake, portalCookie);
  const { data: duplicate } = await request("/api/customer-portal", 201, intake, portalCookie);
  assert.equal(serviceRequest.id, duplicate.id);
  await finishService(serviceRequest.id);
  const { data: completed } = await request("/api/customer-portal", 200, undefined, portalCookie);
  const closedRequest = completed.requests.find(entry => entry.id === serviceRequest.id);
  assert.equal(closedRequest?.status, "closed");
  assert.ok(!Object.hasOwn(closedRequest, "closed_by"));
  await request("/api/operations/analytics/questions", 401, undefined, portalCookie);
  return { opportunityId: opportunity.id, quoteId: quote.id, quoteDecisionId: decision.id, convertedProjectId: converted.projectId, quoteServiceId: service.serviceJobId,
    agreementId: agreement.id, attachmentPath: filePath + "/" + attachment.id, serviceRequestId: serviceRequest.id };
}

function maintenanceActions(id, adminCookie, operator) {
  const path = "/api/operations/maintenance/work-orders/" + id;
  return {
    change: async (action, status, cookie = operator.cookie, fields = {}) => {
      const { data } = await request(path, 200, { action, ...fields }, cookie, "PATCH");
      assert.equal(data.status, status);
    },
    attempt: (status, action, cookie = operator.cookie) => request(path, status, { action }, cookie, "PATCH"),
    material: (status, fields, cookie = adminCookie) => request(path + "/parts", status, {
      sku: "AIRGAP-BOOT", location: "Warehouse", bin: "A01", ...fields,
    }, cookie),
  };
}

async function qualifyIndustrialWorkflows(adminCookie, operatorCookie, assetId, maintenanceOrderId) {
  const { data: procedure } = await request("/api/sop", 201, {
    assetId, maintenanceOrderId, identifier: "AIRGAP-INSPECTION", title: "Offline fixture inspection",
    department: "Fixture qualification", steps: [{ instruction: "Record the synthetic inspection observation." }],
  }, operatorCookie);
  const procedurePath = "/api/sop/" + procedure.revisionId;
  const transition = (status, cookie, action, editVersion) =>
    request(procedurePath, status, { action, editVersion }, cookie, "PATCH");
  await transition(200, operatorCookie, "submit", 1);
  await transition(403, operatorCookie, "approve", 2);
  await transition(200, adminCookie, "approve", 2);
  await transition(200, adminCookie, "publish", 3);
  const selector = new URLSearchParams({ recordKind: "maintenance", recordId: maintenanceOrderId });
  const { data: procedures } = await request("/api/sop?" + selector, 200, undefined, operatorCookie);
  assert.ok(procedures.procedures.some(entry => entry.revision_id === procedure.revisionId));

  const { data: planSource } = await request("/api/sop", 201, {
    assetId, identifier: "AIRGAP-PREVENTIVE", title: "Offline preventive plan source",
    steps: [{ instruction: "Review the synthetic inspection history.", check: "Record the review." }],
  }, operatorCookie);
  const sourcePath = "/api/sop/" + planSource.revisionId;
  await request(sourcePath, 200, { action: "submit", editVersion: 1 }, operatorCookie, "PATCH");
  await request(sourcePath, 200, { action: "approve", editVersion: 2 }, adminCookie, "PATCH");
  await request(sourcePath, 200, { action: "publish", editVersion: 3 }, adminCookie, "PATCH");
  const manual = new FormData();
  manual.set("kind", "manual");
  manual.set("assetId", assetId);
  manual.set("title", "Offline fixture operator manual");
  manual.set("file", new File(["Offline equipment reference fixture."], "offline-equipment-manual.txt"));
  const { data: uploadedManual } = await request("/api/engineering/uploads", 201, manual, operatorCookie);
  const manualRevisionId = uploadedManual.revisionId;
  await request(`/api/engineering/revisions/${manualRevisionId}`, 200, {}, adminCookie, "PATCH");
  await request("/api/operations/maintenance/plans/assist", 503, {
    assetId, sourceId: planSource.revisionId, goal: "Select a fixture checklist step.",
  }, operatorCookie);
  const firstDue = new Date(Date.now() - 60_000).toISOString();
  const { data: preventivePlan } = await request("/api/operations/maintenance/plans", 201, {
    assetId, name: "Reviewed offline preventive plan", triggerType: "calendar", intervalDays: 30,
    nextDueAt: firstDue, sourceSopRevisionId: planSource.revisionId, reviewed: true,
    checklist: [{ label: "Record the review.", required: true }],
  }, operatorCookie);
  const schedulerPath = "/api/operations/maintenance/scheduler";
  const runs = await Promise.all([request(schedulerPath, 200, {}, operatorCookie), request(schedulerPath, 200, {}, operatorCookie)]);
  assert.equal(runs.reduce((total, run) => total + run.data.workOrdersGenerated, 0), 1);
  const { data: orders } = await request("/api/operations/maintenance/work-orders", 200, undefined, operatorCookie);
  const plannedOrders = orders.workOrders.filter(order => order.planId === preventivePlan.id);
  assert.equal(plannedOrders.length, 1);
  assert.equal(plannedOrders[0].dueAt, firstDue);
  assert.equal(plannedOrders[0].pendingChecklistCount, 1);

  const equipmentPath = "/api/operations/equipment/" + assetId;
  const { data: telemetry } = await request(equipmentPath + "/telemetry", 200, undefined, operatorCookie);
  const machineState = telemetry.tags.find(tag => tag.tagName === "machine_state");
  assert.ok(machineState);
  await request(equipmentPath + "/alarms", 201, {
    tagId: machineState.id, name: "Offline fixture stop", condition: "equals", threshold: "stopped", severity: "high",
  }, operatorCookie);
  await request("/api/operations/telemetry/simulate", 200, { assetId, mode: "stopped" }, operatorCookie);
  const { data: active } = await request(equipmentPath + "/alarms", 200, undefined, operatorCookie);
  const alarm = active.alarms.find(entry => entry.name === "Offline fixture stop");
  assert.equal(alarm.provider, "simulated");
  const condition = { assetId, sourceAlarmId: alarm.id, controlledWorkflow: true, workType: "condition",
    title: "Investigate synthetic stop", idempotencyKey: "airgap-fixture-alarm-intake" };
  const { data: alertOrder } = await request("/api/operations/maintenance/work-orders", 201, condition, operatorCookie);
  const { data: replay } = await request("/api/operations/maintenance/work-orders", 201, condition, operatorCookie);
  assert.equal(alertOrder.id, replay.id);
  await request(equipmentPath + "/alarms/" + alarm.id, 200, {}, operatorCookie);
  const { data: diagnosticDenial } = await request("/api/diagnostics", 403, undefined, operatorCookie);
  assert.equal(diagnosticDenial.code, "DIAGNOSTICS_TLS_REQUIRED");
  return { procedureId: procedure.revisionId, alertOrderId: alertOrder.id, alarmId: alarm.id,
    preventivePlanId: preventivePlan.id, preventiveSourceId: planSource.revisionId,
    preventiveOrderId: plannedOrders[0].id, preventiveFirstDue: firstDue, manualRevisionId };
}

async function qualifyProductionFlow(cookie, assetId, projectId) {
  const item = { sku: "AIRGAP-PRODUCTION-PART", location: "Production Store", bin: "P01" };
  await request("/api/inventory", 201, { ...item, name: "Offline production fixture part", category: "Production",
    unit: "ea", reorder: "0", onHand: "5", confirmed: true }, cookie);
  const { data: job } = await request("/api/operations/production", 201, {
    asset_id: assetId, project_id: projectId, job_code: "AIRGAP-PRODUCTION", title: "Offline production fixture", planned_qty: "3",
  }, cookie);
  const productionPath = `/api/operations/production/${job.id}/events`;
  const event = (status, kind, fields = {}) => request(productionPath, status, {
    kind, idempotencyKey: `airgap-production-${kind}`, ...fields,
  }, cookie);
  await event(409, "material", { ...item, quantity: "1.250" });
  await event(201, "start");
  const consumption = await event(201, "material", { ...item, quantity: "1.250" });
  assert.equal((await event(200, "material", { ...item, quantity: "1.25" })).data.id, consumption.data.id);
  await event(201, "progress", { quantity: "2.000" });
  await event(409, "complete");
  await event(201, "scrap", { quantity: "1.000" });
  await event(201, "complete");
  return { productionJobId: job.id, productionIssueId: consumption.data.id };
}

if (input.phase === "bootstrap") {
  const { data, cookie } = await request("/api/auth/bootstrap", 201, {
    email, password: input.password, displayName: "Offline QA administrator",
    bootstrapToken: readFileSync(process.env.BOOTSTRAP_ADMIN_TOKEN_FILE, "utf8").trim(),
  });
  await request("/api/inventory", 403, undefined, cookie);
  const { data: setup } = await request("/api/auth/mfa/setup", 200, { password: input.password }, cookie);
  const { data: enrollment } = await request("/api/auth/mfa/verify", 200, { code: totp(setup.secret) }, cookie);
  assert.ok(enrollment.recoveryCodes.length > 2);
  console.log(JSON.stringify({ userId: data.user.id, secret: setup.secret, recoveryCodes: enrollment.recoveryCodes.slice(0, 3) }));
} else if (input.phase === "clockRollback") {
  const { cookie } = await request("/api/auth/login",200,{email,password:input.password,mfaCode:input.recoveryCode});
  const read = await request("/api/inventory",503,undefined,cookie);
  assert.equal(read.data.code,"LICENSE_CLOCK_ROLLBACK");
  const installed = await request(`/api/platform/licenses?organizationId=${input.organizationId}`,503,undefined,cookie);
  assert.equal(installed.data.code,"LICENSE_CLOCK_ROLLBACK");
} else {
  const { cookie, data } = await request("/api/auth/login", 200, {
    email, password: input.password, mfaCode: input.secret ? totp(input.secret, 1) : input.recoveryCode,
  });
  assert.equal(data.user.mfaEnabled, true);
  if (input.phase === "restore") {
    assert.equal(data.user.organizationId, input.organizationId);
    assert.equal(data.user.role, "admin");
    assert.equal(data.user.mfaRecoveryAuthenticated, false);
  }
  let revisionId = input.revisionId;
  let operational = input.operational;
  if (input.phase === "activate") {
    await request("/api/inventory", 402, undefined, cookie);
    await request("/api/platform/licenses", 201, input.license, cookie);
    await request("/api/inventory", 201, {
      sku: "AIRGAP-BOOT", name: "Offline fixture", category: "Parts", location: "Warehouse",
      bin: "A01", unit: "ea", onHand: "2", reorder: "1",
    }, cookie);
    const { data: project } = await request("/api/operations/projects", 201, {
      code: "AIRGAP", name: "Offline recovery fixture", customer: "Synthetic customer",
    }, cookie);
    const upload = new FormData();
    upload.set("title", "Offline PLC recovery fixture");
    upload.set("kind", "plc");
    upload.set("projectId", project.id);
    upload.set("file", new File([file], "restore.acd"));
    const { data: revision } = await request("/api/engineering/uploads", 201, upload, cookie);
    revisionId = revision.revisionId;
    if (input.currentCandidate) {
      const { data: customer } = await request("/api/customers", 201, {
        code: "AIRGAP-CUSTOMER", company_name: "Offline synthetic customer", status: "active",
      }, cookie);
      const customerPath = "/api/customers/" + customer.id;
      const { data: facility } = await request(customerPath, 200, {
        action: "facility", code: "PLANT-01", name: "Offline synthetic facility",
      }, cookie, "PATCH");
      await request(customerPath, 200, {
        action: "contact", name: "Offline fixture contact", contact_role: "primary",
        email: "offline-contact@example.test", facility_id: facility.id,
      }, cookie, "PATCH");
      await request(customerPath, 200, { action: "link", resource: "project", id: project.id }, cookie, "PATCH");
      const { data: equipment } = await request("/api/operations/equipment", 201, {
        assetTag: "AIRGAP-TEST-ASSET", name: "Offline fixture equipment", customerSite: "Offline synthetic facility",
        projectId: project.id,
      }, cookie);
      await request(customerPath, 200, { action: "link", resource: "equipment", id: equipment.id }, cookie, "PATCH");
      const operator = await inviteOperator(cookie);
      const { data: maintenance } = await request("/api/operations/maintenance/work-orders", 201, {
        assetId: equipment.id, projectId: project.id, title: "Offline equipment inspection", controlledWorkflow: true,
        idempotencyKey: "airgap-fixture-maintenance-intake",
      }, operator.cookie);
      const industrial = await qualifyIndustrialWorkflows(cookie, operator.cookie, equipment.id, maintenance.id);
      const work = maintenanceActions(maintenance.id, cookie, operator);
      await work.attempt(409, "start");
      await work.change("review", "under_review");
      await work.change("request_approval", "awaiting_approval");
      await work.attempt(403, "approve");
      await work.change("approve", "approved", cookie);
      await work.change("plan", "planned");
      const plannedStart = Date.now() + 86_400_000;
      await work.change("schedule", "scheduled", operator.cookie, {
        scheduledStartAt: new Date(plannedStart).toISOString(), scheduledEndAt: new Date(plannedStart + 3600_000).toISOString(),
      });
      await work.change("assign", "assigned", operator.cookie, { assignedTo: operator.id });
      const { data: reservation } = await work.material(201, { action: "reserve", quantity: "1.250", idempotencyKey: "offline-part-reservation" });
      const { data: supplier } = await request("/api/operations/suppliers", 201, {
        code: "AIRGAP-SUPPLIER", name: "Offline fixture supplier",
      }, cookie);
      const requisitionPayload = { action: "request_purchase", quantity: "3", idempotencyKey: "offline-parts-requisition" };
      const { data: requisition } = await work.material(201, requisitionPayload);
      const { data: replayedRequisition } = await work.material(200, requisitionPayload);
      assert.equal(replayedRequisition.id, requisition.id);
      const orderPath = "/api/operations/purchase-orders";
      const { data: order } = await request(orderPath, 201, {
        poNumber: "AIRGAP-PO", supplierId: supplier.id, purchaseRequestId: requisition.id, unitPrice: "2.1250",
      }, cookie);
      await request(orderPath + "/" + order.id + "/status", 200, { status: "submitted" }, cookie);
      await request(orderPath + "/" + order.id + "/status", 200, { status: "ordered" }, cookie);
      const { data: orders } = await request(orderPath + "?number=AIRGAP-PO", 200, undefined, cookie);
      const line = orders.purchaseOrders.find(record => record.id === order.id).lines[0];
      const receiptPath = orderPath + "/" + order.id + "/receive";
      const partial = { lineId: line.id, quantity: "1.250", location: "Warehouse", bin: "A01", idempotencyKey: "offline-receipt-partial" };
      await request(receiptPath, 201, partial, cookie);
      await request(receiptPath, 200, partial, cookie);
      await request(receiptPath, 201, { ...partial, quantity: "1.750", idempotencyKey: "offline-receipt-final" }, cookie);
      await work.change("start", "in_progress");
      const issue = { action: "used", quantity: "1.000", unitCost: line.unitPrice, idempotencyKey: "offline-parts-issue" };
      const { data: issued } = await work.material(201, issue, operator.cookie);
      const { data: replayedIssue } = await work.material(200, issue, operator.cookie);
      assert.equal(issued.id, replayedIssue.id);
      assert.equal(issued.amount, "2.1250");
      const { data: returned } = await work.material(201, { action: "returned", quantity: "1.000",
        idempotencyKey: "offline-parts-return" }, operator.cookie);
      assert.equal(returned.amount, "-2.1250");
      await work.change("complete", "completed", operator.cookie, { notes: "Inspected equipment and returned fixture parts." });
      await work.attempt(409, "close");
      await work.attempt(403, "verify");
      await work.change("verify", "verified", cookie);
      await work.change("close", "closed");
      const downtimePath = `/api/operations/equipment/${equipment.id}/downtime`;
      const downtimeOpening = {
        reason: "Inspection after repair", startedAt: new Date(Date.now()-60_000).toISOString(),
        maintenanceWorkOrderId: maintenance.id, idempotencyKey: "offline-equipment-downtime",
      };
      const { data: recordedDowntime } = await request(downtimePath,201,downtimeOpening,cookie);
      const downtimeClosure = { notes:"Equipment returned to service." };
      const { data: closedDowntime } = await request(downtimePath+"/"+recordedDowntime.id,200,downtimeClosure,cookie,"PATCH");
      const { data: suppliers } = await request("/api/operations/suppliers", 200, undefined, cookie);
      const savedSupplier = suppliers.suppliers.find(entry => entry.id === supplier.id);
      await request("/api/operations/suppliers/" + supplier.id, 200, {
        revision: savedSupplier.revision, name: savedSupplier.name, leadTimeDays: 4, isActive: false,
      }, cookie, "PUT");
      operational = { customerId: customer.id, projectId: project.id, equipmentId: equipment.id, workOrderId: maintenance.id,
        orderId: order.id, supplierId: supplier.id, reservationId: reservation.id, requisitionId: requisition.id, ...industrial,
        downtimeOpening,downtimeClosure,downtimeId:recordedDowntime.id,downtimeEndedAt:closedDowntime.endedAt,
        ...await qualifyProductionFlow(operator.cookie, equipment.id, project.id),
        ...await completeCustomerAndService(cookie, operator.cookie, customerPath, equipment) };
    }
    console.log(JSON.stringify({ revisionId, operational }));
  }
  const { data: inventory } = await request("/api/inventory", 200, undefined, cookie);
  assert.ok(inventory.items.some(item => item.sku === "AIRGAP-BOOT"));
  if (operational) {
    assert.equal(inventory.items.find(item => item.sku === "AIRGAP-PRODUCTION-PART")?.onHand, "3.750");
    const { data: jobs } = await request("/api/operations/production", 200, undefined, cookie);
    const production = jobs.records.find(job => job.id === operational.productionJobId);
    assert.equal(production.asset_id, operational.equipmentId);
    assert.equal(production.project_id, operational.projectId);
    assert.equal(production.status, "completed");
    assert.equal(production.completed_qty, "2.000");
    assert.equal(production.scrap_qty, "1.000");
    const { data: history } = await request(`/api/operations/production/${production.id}/events`, 200, undefined, cookie);
    assert.deepEqual(history.events.map(event => event.kind).sort(), ["complete", "material", "progress", "scrap", "start"]);
    assert.equal(history.events.find(event => event.kind === "material").id, operational.productionIssueId);
    const { data: stored } = await request("/api/customers/" + operational.customerId, 200, undefined, cookie);
    assert.equal(stored.customer.code, "AIRGAP-CUSTOMER");
    assert.deepEqual(stored.facilities.map(facility => facility.code), ["PLANT-01"]);
    assert.deepEqual(stored.contacts.map(contact => contact.email), ["offline-contact@example.test"]);
    assert.deepEqual(stored.projects.map(project => project.id).sort(), [operational.projectId, operational.convertedProjectId].sort());
    assert.deepEqual(stored.equipment.map(equipment => equipment.id), [operational.equipmentId]);
    assert.deepEqual(stored.maintenance.map(order => order.id).sort(),
      [operational.workOrderId, operational.alertOrderId, operational.preventiveOrderId].sort());
    const { data: orderDetail } = await request("/api/operations/maintenance/work-orders/" + operational.workOrderId, 200, undefined, cookie);
    assert.equal(orderDetail.workOrder.status, "closed");
    assert.equal(orderDetail.workOrder.totalCost, "0.0000");
    assert.deepEqual(orderDetail.agreementCoverage.map(entry=>[entry.code,entry.revision,entry.scope]),
      [["AIRGAP-WARRANTY",1,"equipment"]]);
    const equipmentDowntimePath = `/api/operations/equipment/${operational.equipmentId}/downtime`;
    const { data: downtime } = await request(equipmentDowntimePath,200,undefined,cookie);
    const repairDowntime = downtime.downtime.find(event => event.id === operational.downtimeId);
    assert.equal(repairDowntime.maintenanceWorkOrderId,operational.workOrderId);
    assert.equal(repairDowntime.notes,operational.downtimeClosure.notes);
    assert.equal(repairDowntime.endedAt,operational.downtimeEndedAt);
    const { data: openReplay } = await request(equipmentDowntimePath,200,operational.downtimeOpening,cookie);
    assert.deepEqual(openReplay,{id:operational.downtimeId,replayed:true});
    const { data: closeReplay } = await request(equipmentDowntimePath+"/"+operational.downtimeId,200,operational.downtimeClosure,cookie,"PATCH");
    assert.deepEqual(closeReplay,{id:operational.downtimeId,endedAt:operational.downtimeEndedAt,replayed:true});
    assert.equal(orderDetail.reservations.find(reservation => reservation.id === operational.reservationId)?.status, "released");
    assert.equal(orderDetail.purchaseRequests.find(requisition => requisition.id === operational.requisitionId)?.status, "received");
    assert.ok(orderDetail.procedures.some(procedure => procedure.id === operational.procedureId));
    const { data: schedules } = await request("/api/operations/maintenance/plans", 200, undefined, cookie);
    const schedule = schedules.plans.find(plan => plan.id === operational.preventivePlanId);
    assert.equal(schedule.sourceSopRevisionId, operational.preventiveSourceId);
    assert.equal(schedule.sourceCurrent, true);
    assert.equal(schedule.isActive, true);
    assert.equal(schedules.draftAssistanceAvailable, false);
    const nextDue = new Date(operational.preventiveFirstDue);
    nextDue.setUTCDate(nextDue.getUTCDate() + 30);
    assert.equal(schedule.nextDueAt, nextDue.toISOString());
    const { data: retry } = await request("/api/operations/maintenance/scheduler", 200, {}, cookie);
    assert.equal(retry.workOrdersGenerated, 0);
    const { data: maintenanceOrders } = await request("/api/operations/maintenance/work-orders", 200, undefined, cookie);
    const generated = maintenanceOrders.workOrders.filter(order => order.planId === schedule.id);
    assert.deepEqual(generated.map(order => [order.id, order.dueAt, order.status, order.pendingChecklistCount]),
      [[operational.preventiveOrderId, operational.preventiveFirstDue, "scheduled", 1]]);
    const referencePath = "/api/sop?" + new URLSearchParams({ recordKind: "equipment", recordId: operational.equipmentId });
    const { data: references } = await request(referencePath, 200, undefined, cookie);
    assert.deepEqual(references.manuals.map(manual => [manual.revision_id, manual.revision, manual.file_name]),
      [[operational.manualRevisionId, 1, "offline-equipment-manual.txt"]]);
    const { data: snippets } = await request(referencePath + "&q=inspection%20history", 200, undefined, cookie);
    assert.deepEqual(snippets.procedures.map(source => [source.revision_id, source.step_number, source.instruction]),
      [[operational.preventiveSourceId, 1, "Review the synthetic inspection history."]]);
    const downloadedManual = await fetch(application + `/api/engineering/revisions/${operational.manualRevisionId}`,
      { headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000) });
    assert.equal(downloadedManual.status, 200);
    assert.equal(await downloadedManual.text(), "Offline equipment reference fixture.");
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const costsPath = `/api/operations/analytics/maintenance-costs?assetId=${operational.equipmentId}&from=${from}&through=${today}`;
    const { data: costs } = await request(costsPath, 200, undefined, cookie);
    assert.equal(costs.total, "0.0000");
    assert.equal(costs.count, 2);
    assert.deepEqual(costs.entries.map(entry => entry.amount).sort(), ["-2.1250", "2.1250"]);
    const { data: alertOrder } = await request("/api/operations/maintenance/work-orders/" + operational.alertOrderId, 200, undefined, cookie);
    assert.equal(alertOrder.workOrder.source_alarm_id, operational.alarmId);
    const { data: alarms } = await request("/api/operations/equipment/" + operational.equipmentId + "/alarms", 200, undefined, cookie);
    assert.ok(alarms.alarms.find(alarm => alarm.id === operational.alarmId && alarm.provider === "simulated")?.acknowledgedAt);
    const savedQuote = stored.quotes.find(quote => quote.id === operational.quoteId);
    assert.equal(stored.opportunities.find(opportunity => opportunity.id === operational.opportunityId)?.stage, "won");
    assert.equal(savedQuote.status, "accepted");
    assert.equal(savedQuote.portal_revision,2);
    assert.equal(savedQuote.decision_reference,`Customer portal decision ${operational.quoteDecisionId}`);
    assert.equal(savedQuote.opportunity_id, operational.opportunityId);
    assert.equal(savedQuote.project_id, operational.convertedProjectId);
    assert.equal(savedQuote.service_job_id, operational.quoteServiceId);
    assert.equal(savedQuote.revisions.find(revision => revision.revision === 2).total, "35.91");
    for (const id of [operational.quoteServiceId, operational.serviceRequestId]) {
      assert.equal(stored.service.find(job => job.id === id)?.status, "closed");
      const { data: worklog } = await request(`/api/operations/service/${id}/worklog`, 200, undefined, cookie);
      assert.ok(worklog.job.closed_at && worklog.job.closed_by);
      assert.deepEqual(worklog.updates.map(update => update.status).sort(), ["closed", "completed", "in_progress", "scheduled"]);
      assert.deepEqual(worklog.agreementCoverage.map(entry=>[entry.code,entry.revision,entry.scope]),
        [["AIRGAP-WARRANTY",1,"equipment"]]);
      const { data: labor } = await request(`/api/operations/service/${id}/labor`,200,undefined,cookie);
      assert.equal(labor.minutes,"45");
      assert.deepEqual(labor.totals,[{currency:"USD",amount:"66.8426",minutes:"45"}]);
    }
    const reportPath = "/api/operations/analytics/questions";
    const { data: reports } = await request(reportPath, 200, undefined, cookie);
    assert.ok(reports.questions.some(report => report.id === "service-status"));
    const { data: statusReport } = await request(reportPath, 200, {
      question: "Show field service work orders by status",
    }, cookie);
    assert.deepEqual(statusReport.counts, [{category:"closed",count:"2"}]);
    const { data: agreements } = await request(`/api/customers/${operational.customerId}/agreements`, 200, undefined, cookie);
    assert.equal(agreements.agreements.find(agreement => agreement.id === operational.agreementId)?.published_revision, 1);
    const agreementFile = await fetch(application + operational.attachmentPath,
      { headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000) });
    assert.equal(agreementFile.status, 200);
    assert.equal(await agreementFile.text(), "Offline agreement supporting document");
    const { data: orders } = await request("/api/operations/purchase-orders?number=AIRGAP-PO", 200, undefined, cookie);
    assert.equal(orders.purchaseOrders[0].id, operational.orderId);
    assert.equal(orders.purchaseOrders[0].status, "received");
    assert.equal(orders.purchaseOrders[0].lines[0].receivedQty, "3.000");
    const { data: suppliers } = await request("/api/operations/suppliers", 200, undefined, cookie);
    const supplier = suppliers.suppliers.find(entry => entry.id === operational.supplierId);
    assert.equal(supplier.isActive, false);
    assert.equal(supplier.leadTimeDays, 4);
  }
  assert.ok(revisionId);
  const download = await fetch(application + `/api/engineering/revisions/${revisionId}`, {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
  });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), file);
  assert.equal(download.headers.get("x-file-sha256"), createHash("sha256").update(file).digest("hex"));
}
