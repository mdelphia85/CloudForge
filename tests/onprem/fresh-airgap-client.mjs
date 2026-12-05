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

if (input.phase === "bootstrap") {
  const { data, cookie } = await request("/api/auth/bootstrap", 201, {
    email, password: input.password, displayName: "Offline QA administrator",
    bootstrapToken: readFileSync(process.env.BOOTSTRAP_ADMIN_TOKEN_FILE, "utf8").trim(),
  });
  await request("/api/inventory", 403, undefined, cookie);
  const { data: setup } = await request("/api/auth/mfa/setup", 200, { password: input.password }, cookie);
  const { data: enrollment } = await request("/api/auth/mfa/verify", 200, { code: totp(setup.secret) }, cookie);
  assert.ok(enrollment.recoveryCodes.length > 1);
  console.log(JSON.stringify({ userId: data.user.id, secret: setup.secret, recoveryCodes: enrollment.recoveryCodes.slice(0, 2) }));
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
      const { data: maintenance } = await request("/api/operations/maintenance/work-orders", 201, {
        assetId: equipment.id, title: "Offline equipment inspection", controlledWorkflow: true,
        idempotencyKey: "airgap-fixture-maintenance-intake",
      }, cookie);
      const { data: supplier } = await request("/api/operations/suppliers", 201, {
        code: "AIRGAP-SUPPLIER", name: "Offline fixture supplier",
      }, cookie);
      const { data: requisition } = await request("/api/operations/purchasing", 201, {
        sku: "AIRGAP-BOOT", quantity: "3", project_id: project.id,
      }, cookie);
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
      const { data: suppliers } = await request("/api/operations/suppliers", 200, undefined, cookie);
      const savedSupplier = suppliers.suppliers.find(entry => entry.id === supplier.id);
      await request("/api/operations/suppliers/" + supplier.id, 200, {
        revision: savedSupplier.revision, name: savedSupplier.name, leadTimeDays: 4, isActive: false,
      }, cookie, "PUT");
      operational = { customerId: customer.id, projectId: project.id, equipmentId: equipment.id, workOrderId: maintenance.id,
        orderId: order.id, supplierId: supplier.id };
    }
    console.log(JSON.stringify({ revisionId, operational }));
  }
  const { data: inventory } = await request("/api/inventory", 200, undefined, cookie);
  assert.ok(inventory.items.some(item => item.sku === "AIRGAP-BOOT"));
  if (operational) {
    const { data: stored } = await request("/api/customers/" + operational.customerId, 200, undefined, cookie);
    assert.equal(stored.customer.code, "AIRGAP-CUSTOMER");
    assert.deepEqual(stored.facilities.map(facility => facility.code), ["PLANT-01"]);
    assert.deepEqual(stored.contacts.map(contact => contact.email), ["offline-contact@example.test"]);
    assert.deepEqual(stored.projects.map(project => project.id), [operational.projectId]);
    assert.deepEqual(stored.equipment.map(equipment => equipment.id), [operational.equipmentId]);
    assert.deepEqual(stored.maintenance.map(order => order.id), [operational.workOrderId]);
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
