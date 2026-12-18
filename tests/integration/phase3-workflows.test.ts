import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { call, closeDatabases, itemBody, loadHandlers, movementKey, ORIGIN, resetDatabase, seedActors, testPool, type Actors, type Handlers } from "./harness";
import * as resources from "@/app/api/operations/[resource]/route";
import * as suppliersRoute from "@/app/api/operations/suppliers/route";
import * as supplierRoute from "@/app/api/operations/suppliers/[id]/route";
import * as purchaseOrders from "@/app/api/operations/purchase-orders/route";
import * as purchaseStatus from "@/app/api/operations/purchase-orders/[id]/status/route";
import * as receive from "@/app/api/operations/purchase-orders/[id]/receive/route";
import * as reservations from "@/app/api/operations/reservations/route";
import * as reservationRelease from "@/app/api/operations/reservations/[id]/route";
import * as materialShortages from "@/app/api/operations/material-shortages/route";
import * as productionEvents from "@/app/api/operations/production/[id]/events/route";
import * as bomRevisions from "@/app/api/operations/engineering/bom-revisions/route";
import * as bomStatus from "@/app/api/operations/engineering/bom-revisions/[id]/status/route";
import * as changeOrders from "@/app/api/operations/engineering/change-orders/route";
import * as changeAction from "@/app/api/operations/engineering/change-orders/[id]/action/route";
import * as planning from "@/app/api/operations/projects/[id]/planning/route";
import * as workCenters from "@/app/api/operations/production/work-centers/route";
import * as shifts from "@/app/api/operations/production/shifts/route";
import * as assignments from "@/app/api/operations/production/assignments/route";
import * as downtime from "@/app/api/operations/production/downtime/route";
import * as serviceParts from "@/app/api/operations/service/[id]/parts/route";
import * as serviceUpdates from "@/app/api/operations/service/[id]/updates/route";
import * as serviceWorklog from "@/app/api/operations/service/[id]/worklog/route";
import * as serviceInstalls from "@/app/api/operations/service/[id]/installs/route";
import * as approvedRevisionsRoute from "@/app/api/operations/engineering/approved-revisions/route";
import * as overview from "@/app/api/operations/overview/route";
import * as uploadRoute from "@/app/api/engineering/documents/[id]/revisions/route";
import * as revisionRoute from "@/app/api/engineering/revisions/[id]/route";

type DynamicHandler<P extends Record<string, string>> = (request: Request, context: { params: Promise<P> }) => Promise<Response>;
type Row = Record<string, unknown>;
const dynamicCall = <P extends Record<string, string>>(
  handler: DynamicHandler<P>,
  params: P,
  options: Parameters<typeof call>[1] = {},
) => call((request) => handler(request, { params: Promise.resolve(params) }), options);
const addResource = (resource: string, body: Record<string, unknown>, cookie: string) =>
  call((request) => resources.POST(request, { params: Promise.resolve({ resource }) }), { method: "POST", cookie, body });

let h: Handlers;
let actors: Actors;
let projectId: string;
let assetId: string;
let itemId: string;
let productionJobId: string;
let serviceJobId: string;
let revisionId: string;
const stockSku = "P3-CTRL-1";

beforeAll(async () => {
  await resetDatabase();
  h = await loadHandlers();
  actors = await seedActors(h);
});
afterAll(closeDatabases);

describe("Phase 3 cross-department workflows", () => {
  it("receives purchase orders into inventory with explicit overage authorization and safe replay", async () => {
    const project = await addResource("projects", { code: "P3-001", name: "Press upgrade", customer: "Example Works" }, actors.admin.cookie);
    expect(project.status).toBe(201);
    projectId = project.body.id;
    const item = await call(h.inventory.POST, {
      method: "POST", cookie: actors.admin.cookie,
      body: itemBody({ sku: stockSku, name: "PLC module", onHand: "10", reorder: "2" }),
    });
    expect(item.status).toBe(201);
    const itemRow = await testPool().query("SELECT id FROM inventory_items WHERE sku=$1", [stockSku]);
    itemId = itemRow.rows[0].id;

    const supplier = await call(suppliersRoute.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { code: "CTRL-SUP", name: "Controls Supply", email: "orders@example.test", leadTimeDays: 14 },
    });
    expect(supplier.status).toBe(201);
    const supplierWrite = (cookie: string, data: object) => call(suppliersRoute.POST, {
      method: "POST", cookie, body: data,
    });
    expect((await supplierWrite(actors.viewer.cookie, { code: "DENIED-SUP", name: "Denied Supplier" })).status).toBe(403);
    expect(await supplierWrite(actors.operator.cookie, { code: "CTRL-SUP", name: "Duplicate" })).toMatchObject({
      status: 409, body: { code: "DUPLICATE" },
    });
    expect(await supplierWrite(actors.operator.cookie, { code: "INVALID-SUP", name: "Invalid", leadTimeDays: -1 })).toMatchObject({
      status: 400, body: { code: "INVALID_SUPPLIER" },
    });
    const suppliers = await call(suppliersRoute.GET, { cookie: actors.viewer.cookie });
    expect(suppliers.body.suppliers).toEqual([expect.objectContaining({
      id: supplier.body.id, code: "CTRL-SUP", name: "Controls Supply", leadTimeDays: 14,
    })]);
    const po = await call(purchaseOrders.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: {
        poNumber: "P3-PO-001", supplierId: supplier.body.id, projectId,
        lines: [{ sku: stockSku, quantity: "5", unitPrice: "12.5" }],
      },
    });
    expect(po.status).toBe(201);
    const orderId = po.body.id as string;
    expect((await dynamicCall(purchaseStatus.POST, { id: orderId }, {
      method: "POST", cookie: actors.operator.cookie, body: { status: "submitted" },
    })).status).toBe(200);
    expect((await dynamicCall(purchaseStatus.POST, { id: orderId }, {
      method: "POST", cookie: actors.operator.cookie, body: { status: "ordered" },
    })).status).toBe(200);
    const lineId = (await testPool().query("SELECT id FROM purchase_order_lines WHERE purchase_order_id=$1", [orderId])).rows[0].id as string;
    const firstKey = movementKey() + "-receipt-a";
    const firstReceipt = { lineId, quantity: "4", location: "Main warehouse", bin: "A-01", idempotencyKey: firstKey };
    expect((await dynamicCall(receive.POST, { id: orderId }, {
      method:"POST", body:firstReceipt,
    })).status).toBe(401);
    const warehouseBin = "WHERE item_id=$1 AND location='Main warehouse' AND bin='A-01'";
    await testPool().query(`UPDATE inventory_stock SET on_hand=999999999999.999 ${warehouseBin}`, [itemId]);
    try {
      expect(await dynamicCall(receive.POST, { id: orderId }, {
        method: "POST", cookie: actors.operator.cookie, body: firstReceipt,
      })).toMatchObject({ status: 409, body: { code: "STOCK_LIMIT_EXCEEDED" } });
      expect((await testPool().query(`SELECT on_hand::text FROM inventory_stock ${warehouseBin}`, [itemId])).rows)
        .toEqual([{on_hand:"999999999999.999"}]);
    } finally { await testPool().query(`UPDATE inventory_stock SET on_hand=10 ${warehouseBin}`, [itemId]); }
    await testPool().query(
      "ALTER TABLE audit_events ADD CONSTRAINT test_reject_purchase_audit CHECK (action <> 'purchase_order.received') NOT VALID",
    );
    try {
      expect(await dynamicCall(receive.POST, { id: orderId }, {
        method: "POST", cookie: actors.operator.cookie, body: firstReceipt,
      })).toMatchObject({ status: 400, body: { code: "INVALID_REFERENCE" } });
    } finally {
      await testPool().query("ALTER TABLE audit_events DROP CONSTRAINT test_reject_purchase_audit");
    }
    const gate = await testPool().connect();
    const receiptGate = 97515042;
    await gate.query("SELECT pg_advisory_lock($1)", [receiptGate]);
    let pendingReceipt: ReturnType<typeof dynamicCall> | undefined;
    try {
      await gate.query(`CREATE FUNCTION test_pause_purchase_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.action='purchase_order.received' THEN PERFORM pg_advisory_xact_lock(97515042); END IF;
          RETURN NEW;
        END; $$;
        CREATE TRIGGER test_pause_purchase_receipt BEFORE INSERT ON audit_events
        FOR EACH ROW EXECUTE FUNCTION test_pause_purchase_receipt();`);
      pendingReceipt = dynamicCall(receive.POST, { id:orderId }, {
        method:"POST", cookie:actors.operator.cookie, body:firstReceipt,
      });
      let disconnected = false;
      for (let attempt = 0; attempt < 60; attempt++) {
        const result = await gate.query<{ terminated: boolean }>(
          `SELECT pg_terminate_backend(pid) AS terminated FROM pg_locks
             WHERE locktype='advisory' AND classid=0 AND objid=$1 AND NOT granted
             AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`, [receiptGate],
        );
        if (result.rows[0]?.terminated) {
          disconnected = true;
          break;
        }
        await pause(50);
      }
      expect(disconnected).toBe(true);
      expect((await pendingReceipt).status).toBe(500);
    } finally {
      try {
        await gate.query("SELECT pg_advisory_unlock($1)", [receiptGate]);
        await pendingReceipt;
        await gate.query("DROP TRIGGER IF EXISTS test_pause_purchase_receipt ON audit_events; DROP FUNCTION IF EXISTS test_pause_purchase_receipt()");
      } finally {
        gate.release();
      }
    }
    const afterFailure = await testPool().query(
      `SELECT p.status, l.received_qty::text, s.on_hand::text,
        (SELECT count(*)::int FROM purchase_receipts WHERE idempotency_key=$2) AS receipts,
        (SELECT count(*)::int FROM inventory_movements WHERE idempotency_key=$3) AS movements,
        (SELECT count(*)::int FROM project_cost_entries WHERE source_reference='PO P3-PO-001') AS costs
        FROM purchase_orders p JOIN purchase_order_lines l ON l.purchase_order_id=p.id
        JOIN inventory_stock s ON s.item_id=l.item_id WHERE p.id=$1`,
      [orderId, firstKey, "po-receipt:" + firstKey],
    );
    expect(afterFailure.rows).toEqual([{
      status: "ordered", received_qty: "0.000", on_hand: "10.000", receipts: 0, movements: 0, costs: 0,
    }]);
    const concurrent = await Promise.all(Array.from({ length: 2 }, () => dynamicCall(receive.POST, { id: orderId }, {
      method: "POST", cookie: actors.operator.cookie, body: firstReceipt,
    })));
    expect(concurrent.map(result => result.status).sort()).toEqual([200,201]);
    expect(concurrent[0].body.id).toBe(concurrent[1].body.id);
    expect((await dynamicCall(receive.POST, { id: orderId }, {
      method: "POST", cookie: actors.operator.cookie, body: firstReceipt,
    })).status).toBe(200);
    expect(await dynamicCall(receive.POST, { id: randomUUID() }, {
      method: "POST", cookie: actors.operator.cookie, body: firstReceipt,
    })).toMatchObject({ status: 409, body: { code: "KEY_REUSED" } });
    const overage = { ...firstReceipt, quantity: "2", idempotencyKey: movementKey() + "-receipt-b" };
    expect((await dynamicCall(receive.POST, { id: orderId }, {
      method: "POST", cookie: actors.operator.cookie, body: overage,
    })).status).toBe(409);
    expect((await dynamicCall(receive.POST, { id: orderId }, {
      method:"POST", cookie:actors.operator.cookie, body:{...overage,authorizeOverage:true},
    })).status).toBe(403);
    const authorized = await dynamicCall(receive.POST, { id: orderId }, {
      method: "POST", cookie: actors.admin.cookie, body: { ...overage, authorizeOverage: true },
    });
    expect(authorized.status).toBe(201);
    expect((await dynamicCall(receive.POST, { id: orderId }, {
      method: "POST", cookie: actors.admin.cookie, body: { ...overage, authorizeOverage: true },
    })).status).toBe(200);
    const balance = await testPool().query(
      "SELECT on_hand::text FROM inventory_stock WHERE item_id=$1 AND location='Main warehouse' AND bin='A-01'",
      [itemId],
    );
    expect(balance.rows[0].on_hand).toBe("16.000");
    const receipts = await testPool().query("SELECT count(*)::int AS n FROM purchase_receipts WHERE purchase_order_line_id=$1", [lineId]);
    expect(receipts.rows[0].n).toBe(2);
    expect((await testPool().query(
      "SELECT status FROM purchase_orders WHERE id=$1", [orderId],
    )).rows[0].status).toBe("received");
    const projectPlan = await dynamicCall(planning.GET, { id: projectId }, { cookie: actors.admin.cookie });
    expect(projectPlan.body.purchaseOrders).toEqual(expect.arrayContaining([
      expect.objectContaining({ poNumber: "P3-PO-001", status: "received" }),
    ]));

    const cancel = (id: string, cookie: string) => dynamicCall(purchaseStatus.POST, { id }, {
      method: "POST", cookie, body: { status: "cancelled" },
    });
    expect(await cancel(orderId, actors.operator.cookie)).toMatchObject({
      status: 409, body: { code: "INVALID_TRANSITION" },
    });
    const draft = await call(purchaseOrders.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { poNumber: "P3-PO-CANCEL", supplierId: supplier.body.id,
        lines: [{ sku: stockSku, quantity: "2", unitPrice: "12.5" }] },
    });
    expect(draft.status).toBe(201);
    expect((await cancel(draft.body.id, actors.viewer.cookie)).status).toBe(403);
    expect(await cancel(draft.body.id, actors.operator.cookie)).toMatchObject({
      status: 200, body: { status: "cancelled" },
    });
    const listings = await call(purchaseOrders.GET, { cookie: actors.viewer.cookie });
    expect(listings.body.purchaseOrders).toEqual(expect.arrayContaining([
      expect.objectContaining({ poNumber: "P3-PO-CANCEL", status: "cancelled" }),
    ]));
    const cancellationAudit = await testPool().query(
      "SELECT details FROM audit_events WHERE entity_id=$1 AND action='purchase_order.status_changed'", [draft.body.id],
    );
    expect(cancellationAudit.rows).toEqual([{ details: { from: "draft", to: "cancelled" } }]);
  });

  it("finds older purchase orders and traverses timestamp ties without duplicate or missing rows", async () => {
    const { rows: [{ id: supplierId, organization_id: organizationId }] } = await testPool().query(
      "SELECT id,organization_id FROM suppliers WHERE code='CTRL-SUP'",
    );
    await testPool().query(
      `INSERT INTO purchase_orders (organization_id,po_number,supplier_id,created_by,created_at)
       SELECT $1,'PAGE-FILLER-'||n,$2,$3,'2030-01-01T00:00:00Z'::timestamptz
       FROM generate_series(1,202) n`,
      [organizationId,supplierId,actors.admin.id],
    );
    try {
      const list = (query = "") => call(purchaseOrders.GET, {
        path: "/api/operations/purchase-orders" + query, cookie: actors.viewer.cookie,
      });
      const first = await list();
      expect(first.status).toBe(200);
      expect(first.body.purchaseOrders).toHaveLength(200);
      const second = await list("?before=" + first.body.nextCursor);
      const ids = [...first.body.purchaseOrders, ...second.body.purchaseOrders].map(row => row.id);
      expect(new Set(ids).size).toBe(204);
      expect(ids).toHaveLength(204);
      expect(second.body.nextCursor).toBeNull();
      expect((await list("?number=p3-po-001&status=received&limit=1")).body).toMatchObject({
        purchaseOrders: [{ poNumber: "P3-PO-001", lines: [{ sku: stockSku, orderedQty: "5.000", receivedQty: "6.000" }] }],
        nextCursor: null,
      });
      for (const query of ["?limit=201", "?before=invalid", "?status=unknown"]) {
        expect((await list(query)).status).toBe(400);
      }
    } finally {
      await testPool().query("DELETE FROM purchase_orders WHERE organization_id=$1 AND po_number LIKE 'PAGE-FILLER-%'", [organizationId]);
    }
  });

  it("updates suppliers with conflict detection and keeps existing orders after deactivation", async () => {
    const created = await call(suppliersRoute.POST, {
      method: "POST", cookie: actors.operator.cookie, body: { code: "SERVICE-SUP", name: "Service parts supplier" },
    });
    expect(created.status).toBe(201);
    const id = String(created.body.id);
    const createOrder = (poNumber: string) => call(purchaseOrders.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { poNumber, supplierId: id, lines: [{ sku: stockSku, quantity: "1" }] },
    });
    const prior = await createOrder("SUPPLIER-EXISTING-PO");
    expect(prior.status).toBe(201);
    const list = async () => {
      const response = await call(suppliersRoute.GET, { cookie: actors.viewer.cookie });
      return response.body.suppliers.find((row: Row) => row.id === id);
    };
    const { revision } = await list();
    const details = { revision, name: "Updated service supplier", contactName: "Synthetic contact",
      email: "service@example.test", phone: "5550100", leadTimeDays: 6, isActive: false };
    const update = (body: object, cookie = actors.operator.cookie) => dynamicCall(supplierRoute.PUT, { id }, {
      path: "/api/operations/suppliers/" + id, method: "PUT", cookie, body,
    });
    expect((await update(details, actors.viewer.cookie)).status).toBe(403);
    expect((await update({...details, isActive: "false"})).status).toBe(400);
    expect((await update({...details, email: "invalid"})).status).toBe(400);
    const competing = await Promise.all([update(details), update(details)]);
    expect(competing.map(result => result.status).sort()).toEqual([200,409]);
    expect(await list()).toMatchObject({ name: details.name, email: details.email, isActive: false, leadTimeDays: 6 });
    expect((await createOrder("SUPPLIER-INACTIVE-PO")).body.code).toBe("SUPPLIER_NOT_FOUND");
    expect((await call(purchaseOrders.GET, { cookie: actors.viewer.cookie })).body.purchaseOrders).toContainEqual(
      expect.objectContaining({ id: prior.body.id, supplierName: details.name }),
    );
    const latest = (await list()).revision;
    await testPool().query("ALTER TABLE audit_events ADD CONSTRAINT test_supplier_audit_failure CHECK (action<>'supplier.updated') NOT VALID");
    try {
      expect((await update({...details, revision: latest, isActive: true})).status).toBe(400);
      expect(await list()).toMatchObject({ isActive: false, revision: latest });
    } finally {
      await testPool().query("ALTER TABLE audit_events DROP CONSTRAINT test_supplier_audit_failure");
    }
    expect((await update({...details, revision: latest, isActive: true})).status).toBe(200);
    expect((await createOrder("SUPPLIER-REACTIVATED-PO")).status).toBe(201);
    const state = await testPool().query("SELECT details FROM audit_events WHERE action='supplier.updated' AND entity_id=$1 ORDER BY occurred_at", [id]);
    expect(state.rows).toEqual([
      { details: { code: "SERVICE-SUP", isActive: false } },
      { details: { code: "SERVICE-SUP", isActive: true } },
    ]);
  });

  it("reserves stock atomically, consumes reservations with production issues, and reports shortages", async () => {
    const job = await addResource("production", {
      project_id: projectId, job_code: "P3-WO-001", title: "Panel assembly", planned_qty: "20",
    }, actors.operator.cookie);
    expect(job.status).toBe(201);
    productionJobId = job.body.id;
    const reservationKey = movementKey() + "-reserve";
    const reservation = await call(reservations.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: {
        sku: stockSku, quantity: "12", location: "Main warehouse", bin: "A-01", idempotencyKey: reservationKey,
        target: { kind: "project", id: projectId },
      },
    });

    {
      const sku = "P3-RESERVE-RACE";
      expect((await call(h.inventory.POST, {
        method: "POST", cookie: actors.admin.cookie,
        body: itemBody({ sku, onHand: "5", reorder: "0" }),
      })).status).toBe(201);
      const reserve = (key: string) => call(reservations.POST, {
        method: "POST", cookie: actors.operator.cookie,
        body: {
          sku, quantity: "4", location: "Main warehouse", bin: "A-01", idempotencyKey: key,
          target: { kind: "project", id: projectId },
        },
      });
      const results = await Promise.all([reserve(movementKey() + "-race-a"), reserve(movementKey() + "-race-b")]);
      expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
      const won = results.find((result) => result.status === 201);
      expect(won).toBeDefined();
      expect((await dynamicCall(reservationRelease.DELETE, { id: won!.body.id }, {
        method: "DELETE", cookie: actors.operator.cookie,
      })).status).toBe(200);
    }
    expect(reservation.status).toBe(201);
    expect((await call(h.movements.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { idempotencyKey: movementKey(), type: "issue", sku: stockSku, quantity: "5", sourceLocation: "Main warehouse", sourceBin: "A-01" },
    })).status).toBe(409);
    expect((await dynamicCall(productionEvents.POST, { id: productionJobId }, {
      method: "POST", cookie: actors.operator.cookie, body: { kind: "start", idempotencyKey: movementKey() + "-start" },
    })).status).toBe(201);
    const issue = await dynamicCall(productionEvents.POST, { id: productionJobId }, {
      method: "POST", cookie: actors.operator.cookie,
      body: { kind: "material", sku: stockSku, quantity: "12", location: "Main warehouse", bin: "A-01", idempotencyKey: movementKey() + "-consume" },
    });
    expect(issue.status).toBe(201);
    const consumed = await testPool().query("SELECT status,consumed_qty::text FROM inventory_reservations WHERE id=$1", [reservation.body.id]);
    expect(consumed.rows[0]).toEqual({ status: "consumed", consumed_qty: "12.000" });

    const bom = await call(bomRevisions.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { projectId, revisionCode: "A", changeNotes: "Initial released BOM", lines: [{ itemId, requiredQty: "12" }] },
    });
    expect(bom.status).toBe(201);
    expect((await dynamicCall(bomStatus.POST, { id: bom.body.id }, {
      method: "POST", cookie: actors.operator.cookie, body: { action: "submit" },
    })).status).toBe(200);
    expect((await dynamicCall(bomStatus.POST, { id: bom.body.id }, {
      method: "POST", cookie: actors.operator.cookie, body: { action: "approve" },
    })).status).toBe(403);
    expect((await dynamicCall(bomStatus.POST, { id: bom.body.id }, {
      method: "POST", cookie: actors.admin.cookie, body: { action: "approve" },
    })).status).toBe(200);
    const change = await call(changeOrders.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: {
        changeNumber: "P3-ECO-001", projectId, title: "Revise panel fuse sizing",
        reason: "Field review identified an updated control-load requirement.",
        changeSummary: "Increase the specified fuse rating.", links: [{ type: "bomRevision", id: bom.body.id }],
      },
    });
    expect(change.status).toBe(201);
    expect((await dynamicCall(changeAction.POST, { id: change.body.id }, {
      method: "POST", cookie: actors.operator.cookie, body: { action: "submit" },
    })).status).toBe(200);
    expect((await dynamicCall(changeAction.POST, { id: change.body.id }, {
      method: "POST", cookie: actors.admin.cookie, body: { action: "approve" },
    })).status).toBe(200);
    const missingImplementationNotes = await dynamicCall(changeAction.POST, { id: change.body.id }, {
      method: "POST", cookie: actors.admin.cookie, body: { action: "implement" },
    });
    expect(missingImplementationNotes.status).toBe(400);
    expect(missingImplementationNotes.body.code).toBe("IMPLEMENTATION_NOTES_REQUIRED");
    const implementationNotes = "Verified approved BOM revision A and confirmed the engineering change at the worksite.";
    expect((await dynamicCall(changeAction.POST, { id: change.body.id }, {
      method: "POST", cookie: actors.admin.cookie, body: { action: "implement", notes: implementationNotes },
    })).body.implementationEvidenceCount).toBe(1);
    expect((await testPool().query(
      "SELECT count(*)::int AS n FROM engineering_change_approvals WHERE change_order_id=$1", [change.body.id],
    )).rows[0].n).toBe(3);
    const bomImplementationEvidence = await testPool().query(
      "SELECT e.bom_revision_id,e.document_revision_id,e.notes,e.verified_by " +
        "FROM engineering_change_implementation_evidence e JOIN engineering_change_links l ON l.id=e.change_order_link_id " +
        "WHERE l.change_order_id=$1",
      [change.body.id],
    );
    expect(bomImplementationEvidence.rows[0]).toEqual({
      bom_revision_id: bom.body.id,
      document_revision_id: null,
      notes: implementationNotes,
      verified_by: actors.admin.id,
    });
    const listedChanges = await call(changeOrders.GET, {
      cookie: actors.admin.cookie,
      path: `/api/operations/engineering/change-orders?projectId=${projectId}`,
    });
    expect(listedChanges.body.changeOrders).toEqual(expect.arrayContaining([
      expect.objectContaining({
        changeNumber: "P3-ECO-001",
        changeSummary: "Increase the specified fuse rating.",
        approvals: expect.arrayContaining([
          expect.objectContaining({ action: "submitted" }),
          expect.objectContaining({ action: "approved" }),
          expect.objectContaining({ action: "implemented" }),
        ]),
        implementationEvidence: expect.arrayContaining([
          expect.objectContaining({ linkType: "bomRevision", bomRevisionCode: "A", notes: implementationNotes }),
        ]),
      }),
    ]));
    const nextBom = await call(bomRevisions.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { projectId, revisionCode: "B", changeNotes: "Approved follow-up", lines: [{ itemId, requiredQty: "12" }] },
    });
    expect(nextBom.status).toBe(201);
    expect((await dynamicCall(bomStatus.POST, { id: nextBom.body.id }, {
      method: "POST", cookie: actors.operator.cookie, body: { action: "submit" },
    })).status).toBe(200);
    expect((await dynamicCall(bomStatus.POST, { id: nextBom.body.id }, {
      method: "POST", cookie: actors.admin.cookie, body: { action: "approve" },
    })).status).toBe(200);
    const activeBoms = await testPool().query(
      "SELECT count(*)::int AS n FROM engineering_bom_revisions WHERE project_id=$1 AND status='approved'",
      [projectId],
    );
    expect(activeBoms.rows[0].n).toBe(1);
    const shortageResult = await call(materialShortages.GET, {
      cookie: actors.admin.cookie,
      path: `/api/operations/material-shortages?projectId=${projectId}`,
    });
    expect(shortageResult.status).toBe(200);
    expect(shortageResult.body.shortages[0]).toMatchObject({
      demandStatus: "approved", bomStatus: "approved", bomRevisionCode: "B",
      requiredQty: "12.000", consumedQty: "12.000",
    });
    expect(Number(shortageResult.body.shortages[0].shortageQty)).toBe(0);
  });

  it("rejects cyclic dependencies and enforces work-center/shift assignments", async () => {
    const assignedTask = await dynamicCall(planning.POST, { id: projectId }, {
      method: "POST", cookie: actors.operator.cookie,
      body: { action: "task", title: "Verify control wiring", discipline: "engineering", assigneeId: actors.admin.id, dueDate: "2026-02-01" },
    });
    expect(assignedTask.status).toBe(201);
    expect((await dynamicCall(planning.POST, { id: projectId }, {
      method: "POST", cookie: actors.operator.cookie,
      body: { action: "taskStatus", taskId: assignedTask.body.id, status: "done" },
    })).status).toBe(200);
    const one = await addResource("tasks", { project_id: projectId, title: "Wire panel", discipline: "production" }, actors.operator.cookie);
    const two = await addResource("tasks", { project_id: projectId, title: "Test panel", discipline: "production" }, actors.operator.cookie);
    const dependency = (recordId: string, dependsOnId: string) =>
      dynamicCall(planning.POST, { id: projectId }, {
        method: "POST", cookie: actors.operator.cookie, body: { action: "dependency", type: "task", recordId, dependsOnId },
      });
    expect((await dependency(one.body.id, two.body.id)).status).toBe(201);
    const cycle = await dependency(two.body.id, one.body.id);
    expect(cycle.status).toBe(409);
    expect(cycle.body.code).toBe("DEPENDENCY_CYCLE");

    const center = await call(workCenters.POST, {
      method: "POST", cookie: actors.operator.cookie, body: { code: "WC-1", name: "Assembly cell 1" },
    });
    const shift = await call(shifts.POST, {
      method: "POST", cookie: actors.operator.cookie, body: { code: "SHIFT-1", name: "Day", startsAt: "07:00", endsAt: "15:00" },
    });
    expect(center.status).toBe(201);
    expect(shift.status).toBe(201);
    const assigned = await call(assignments.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { productionJobId, workCenterId: center.body.id, shiftId: shift.body.id, operatorId: actors.admin.id },
    });
    expect(assigned.status).toBe(201);
    const started = (await testPool().query(
      "SELECT min(created_at) AS started_at FROM production_events WHERE job_id=$1 AND kind='start'",
      [productionJobId],
    )).rows[0].started_at as Date;
    await testPool().query(
      "UPDATE production_job_assignments SET assigned_at=$2 WHERE production_job_id=$1 AND is_active",
      [productionJobId, started],
    );
    const databaseNow = (await testPool().query("SELECT now() AS value")).rows[0].value as Date;
    const downtimeKey = movementKey() + "-downtime";
    const downtimeBody = {
      productionJobId, workCenterId: center.body.id, reason: "Material delay",
      startedAt: started.toISOString(), endedAt: databaseNow.toISOString(),
      notes: "Awaiting material", idempotencyKey: downtimeKey,
    };
    expect((await call(downtime.POST, { method: "POST", cookie: actors.operator.cookie, body: downtimeBody })).status).toBe(201);
    expect((await call(downtime.POST, { method: "POST", cookie: actors.operator.cookie, body: downtimeBody })).status).toBe(200);
  });

  it("rejects downtime before job creation, before assignment/start, and in the future", async () => {
    const job = await addResource("production", {
      project_id: projectId, job_code: "P3-WO-HISTORY-001", title: "Chronology test job", planned_qty: "1",
    }, actors.operator.cookie);
    expect(job.status).toBe(201);
    const jobId = String(job.body.id);
    await testPool().query("UPDATE production_jobs SET created_at=now()-interval '1 hour' WHERE id=$1", [jobId]);
    const center = await call(workCenters.POST, {
      method: "POST", cookie: actors.operator.cookie, body: { code: "WC-HIST", name: "Chronology cell" },
    });
    const shift = await call(shifts.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { code: "SHIFT-HIST", name: "Chronology shift", startsAt: "16:00", endsAt: "23:00" },
    });
    const operatorId = (await testPool().query("SELECT id FROM users WHERE email=$1", [actors.operator.email])).rows[0].id as string;
    const assigned = await call(assignments.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: { productionJobId: jobId, workCenterId: center.body.id, shiftId: shift.body.id, operatorId },
    });
    expect(assigned.status).toBe(201);
    await testPool().query(
      "UPDATE production_job_assignments SET assigned_at=now()-interval '30 minutes' WHERE production_job_id=$1 AND is_active",
      [jobId],
    );
    const queuedTiming = await testPool().query(
      "SELECT a.assigned_at,now() AS database_now FROM production_job_assignments a " +
        "WHERE a.production_job_id=$1 AND a.is_active",
      [jobId],
    );
    const queuedStart = new Date((queuedTiming.rows[0].assigned_at as Date).getTime() + 1000);
    const queuedEnd = new Date((queuedTiming.rows[0].database_now as Date).getTime() - 1000);
    const queuedDowntime = await call(downtime.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: {
        productionJobId: jobId, workCenterId: center.body.id, reason: "Premature delay",
        startedAt: queuedStart.toISOString(), endedAt: queuedEnd.toISOString(), idempotencyKey: movementKey() + "-queued",
      },
    });
    expect(queuedDowntime.status).toBe(409);
    expect(queuedDowntime.body.code).toBe("JOB_NOT_ACTIVE");
    expect((await dynamicCall(productionEvents.POST, { id: jobId }, {
      method: "POST", cookie: actors.operator.cookie, body: { kind: "start", idempotencyKey: movementKey() + "-history-start" },
    })).status).toBe(201);
    const timing = await testPool().query(
      "SELECT j.created_at,a.assigned_at," +
        "(SELECT min(e.created_at) FROM production_events e WHERE e.job_id=j.id AND e.kind='start') AS started_at," +
        "now() AS database_now " +
        "FROM production_jobs j JOIN production_job_assignments a ON a.production_job_id=j.id " +
        "WHERE j.id=$1 AND a.is_active",
      [jobId],
    );
    const row = timing.rows[0] as { created_at: Date; assigned_at: Date; started_at: Date; database_now: Date };
    const attempt = (startedAt: Date, endedAt: Date, key: string) =>
      call(downtime.POST, {
        method: "POST", cookie: actors.operator.cookie,
        body: {
          productionJobId: jobId, workCenterId: center.body.id, reason: "Unscheduled delay",
          startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(), idempotencyKey: key,
        },
      });

    const beforeJob = await attempt(
      new Date(row.created_at.getTime() - 60_000),
      new Date(row.created_at.getTime() - 30_000),
      movementKey() + "-before-job",
    );
    expect(beforeJob.status).toBe(409);
    expect(beforeJob.body.code).toBe("DOWNTIME_BEFORE_JOB");

    const beforeAssignment = await attempt(
      new Date(row.assigned_at.getTime() - 60_000),
      new Date(row.assigned_at.getTime() - 30_000),
      movementKey() + "-before-assignment",
    );
    expect(beforeAssignment.status).toBe(409);
    expect(beforeAssignment.body.code).toBe("DOWNTIME_BEFORE_ASSIGNMENT");

    const beforeStart = await attempt(
      new Date(row.started_at.getTime() - 60_000),
      new Date(row.started_at.getTime() - 30_000),
      movementKey() + "-before-start",
    );
    expect(beforeStart.status).toBe(409);
    expect(beforeStart.body.code).toBe("DOWNTIME_BEFORE_START");

    const future = await attempt(
      new Date(row.database_now.getTime() + 60_000),
      new Date(row.database_now.getTime() + 120_000),
      movementKey() + "-future",
    );
    expect(future.status).toBe(409);
    expect(future.body.code).toBe("FUTURE_DOWNTIME");
  });

  it("prevents overlapping resource overbooking across projects, including concurrent assignments", async () => {
    const makeProject = async (code: string) => {
      const result = await addResource("projects", { code, name: code, customer: "Example Works" }, actors.admin.cookie);
      expect(result.status).toBe(201);
      return String(result.body.id);
    };
    const addResourceAllocation = (project: string, userId: string, startsOn: string, endsOn: string, allocationPercent: string) =>
      dynamicCall(planning.POST, { id: project }, {
        method: "POST", cookie: actors.operator.cookie,
        body: { action: "resource", userId, discipline: "engineering", startsOn, endsOn, allocationPercent },
      });

    const viewerId = (await testPool().query("SELECT id FROM users WHERE email=$1", [actors.viewer.email])).rows[0].id as string;
    const firstProject = await makeProject("P3-ALLOC-A");
    const secondProject = await makeProject("P3-ALLOC-B");
    expect((await addResourceAllocation(firstProject, viewerId, "2026-01-01", "2026-01-10", "70")).status).toBe(201);
    expect((await addResourceAllocation(secondProject, viewerId, "2026-01-10", "2026-01-15", "30")).status).toBe(201);

    const thirdProject = await makeProject("P3-ALLOC-C");
    const overlap = await addResourceAllocation(thirdProject, viewerId, "2026-01-10", "2026-01-15", "40");
    expect(overlap.status).toBe(409);
    expect(overlap.body.code).toBe("ALLOCATION_EXCEEDED");

    const fourthProject = await makeProject("P3-ALLOC-D");
    expect((await addResourceAllocation(fourthProject, viewerId, "2026-01-11", "2026-01-15", "40")).status).toBe(201);

    const concurrentUserId = actors.admin.id;
    const fifthProject = await makeProject("P3-ALLOC-E");
    const sixthProject = await makeProject("P3-ALLOC-F");
    const concurrent = await Promise.all([
      addResourceAllocation(fifthProject, concurrentUserId, "", "", "60"),
      addResourceAllocation(sixthProject, concurrentUserId, "", "", "60"),
    ]);
    expect(concurrent.map((result) => result.status).sort()).toEqual([201, 409]);
  });

  it("authorizes assigned field technicians to use parts and retrieve/record approved controller programs", async () => {
    const partItem = await call(h.inventory.POST, {
      method: "POST", cookie: actors.admin.cookie,
      body: itemBody({ sku: "P3-SERVICE-1", name: "Service fuse", onHand: "5", reorder: "1" }),
    });
    expect(partItem.status).toBe(201);
    const asset = await addResource("assets", {
      project_id: projectId, asset_tag: "P3-ASSET-1", name: "Press controller", customer_site: "Plant 4",
    }, actors.operator.cookie);
    expect(asset.status).toBe(201);
    assetId = asset.body.id;
    const viewerId = (await testPool().query("SELECT id FROM users WHERE email=$1", [actors.viewer.email])).rows[0].id as string;
    const service = await addResource("service", {
      project_id: projectId, asset_id: assetId, title: "Commission controller", assigned_to: viewerId,
    }, actors.admin.cookie);
    expect(service.status).toBe(201);
    serviceJobId = service.body.id;
    const partKey = movementKey() + "-service-used";
    const used = await dynamicCall(serviceParts.POST, { id: serviceJobId }, {
      method: "POST", cookie: actors.viewer.cookie,
      body: { action: "used", sku: "P3-SERVICE-1", quantity: "2", location: "Main warehouse", bin: "A-01", idempotencyKey: partKey },
    });
    expect(used.status).toBe(201);
    expect((await dynamicCall(serviceParts.POST, { id: serviceJobId }, {
      method: "POST", cookie: actors.viewer.cookie,
      body: { action: "returned", sku: "P3-SERVICE-1", quantity: "1", location: "Main warehouse", bin: "A-01", idempotencyKey: movementKey() + "-service-return" },
    })).status).toBe(201);
    expect((await dynamicCall(serviceUpdates.POST, { id: serviceJobId }, {
      method: "POST", cookie: actors.viewer.cookie, body: { updateType: "note", notes: "Site inspection completed." },
    })).status).toBe(201);
    expect((await dynamicCall(serviceWorklog.GET, { id: serviceJobId }, { cookie: actors.viewer.cookie })).status).toBe(200);
    const partBalance = await testPool().query(
      "SELECT on_hand::text FROM inventory_stock s JOIN inventory_items i ON i.id=s.item_id WHERE i.sku='P3-SERVICE-1'",
    );
    expect(partBalance.rows[0].on_hand).toBe("4.000");

    const doc = await addResource("documents", { project_id: projectId, asset_id: assetId, title: "Press PLC", kind: "plc" }, actors.operator.cookie);
    expect(doc.status).toBe(201);
    const form = new FormData();
    form.set("file", new File([new Uint8Array([9, 8, 7])], "press.ACD", { type: "application/octet-stream" }));
    form.set("notes", "Release candidate");
    const uploadResponse = await uploadRoute.POST(
      new Request(`${ORIGIN}/api/engineering/documents/${doc.body.id}/revisions`, { method: "POST", headers: { origin: ORIGIN, cookie: actors.operator.cookie }, body: form }),
      { params: Promise.resolve({ id: String(doc.body.id) }) },
    );
    expect(uploadResponse.status).toBe(201);
    revisionId = (await uploadResponse.json()).id as string;
    expect((await dynamicCall(revisionRoute.PATCH, { id: revisionId }, { method: "PATCH", cookie: actors.admin.cookie })).status).toBe(200);
    const approvedRevisionList = await call(approvedRevisionsRoute.GET, { cookie: actors.admin.cookie });
    expect(approvedRevisionList.body.revisions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: revisionId, documentId: doc.body.id, revision: 1 }),
    ]));
    const programDownload = await revisionRoute.GET(
      new Request(`${ORIGIN}/api/engineering/revisions/${revisionId}`, { headers: { cookie: actors.viewer.cookie } }),
      { params: Promise.resolve({ id: revisionId }) },
    );
    expect(programDownload.status).toBe(200);
    expect(Array.from(new Uint8Array(await programDownload.arrayBuffer()))).toEqual([9, 8, 7]);
    const documentChange = await call(changeOrders.POST, {
      method: "POST", cookie: actors.operator.cookie,
      body: {
        changeNumber: "P3-ECO-DOC-001", projectId, title: "Apply press PLC revision",
        reason: "Approved controls update is required for the press.", links: [{ type: "document", id: doc.body.id }],
      },
    });
    expect(documentChange.status).toBe(201);
    expect((await dynamicCall(changeAction.POST, { id: documentChange.body.id }, {
      method: "POST", cookie: actors.operator.cookie, body: { action: "submit" },
    })).status).toBe(200);
    expect((await dynamicCall(changeAction.POST, { id: documentChange.body.id }, {
      method: "POST", cookie: actors.admin.cookie, body: { action: "approve" },
    })).status).toBe(200);
    const documentLinkId = (await testPool().query(
      "SELECT id FROM engineering_change_links WHERE change_order_id=$1", [documentChange.body.id],
    )).rows[0].id as string;
    const unverifiedImplementation = await dynamicCall(changeAction.POST, { id: documentChange.body.id }, {
      method: "POST", cookie: actors.admin.cookie,
      body: { action: "implement", notes: "The change has been reviewed at the site." },
    });
    expect(unverifiedImplementation.status).toBe(409);
    expect(unverifiedImplementation.body.code).toBe("REVISION_EVIDENCE_REQUIRED");
    const documentImplementationNotes = "Applied approved PLC revision 1 and verified the controller configuration onsite.";
    expect((await dynamicCall(changeAction.POST, { id: documentChange.body.id }, {
      method: "POST", cookie: actors.admin.cookie,
      body: {
        action: "implement", notes: documentImplementationNotes,
        documentRevisions: [{ linkId: documentLinkId, revisionId }],
      },
    })).body.implementationEvidenceCount).toBe(1);
    const listedDocumentChange = await call(changeOrders.GET, {
      cookie: actors.admin.cookie,
      path: `/api/operations/engineering/change-orders?projectId=${projectId}`,
    });
    expect(listedDocumentChange.body.changeOrders).toEqual(expect.arrayContaining([
      expect.objectContaining({
        changeNumber: "P3-ECO-DOC-001",
        approvals: expect.arrayContaining([expect.objectContaining({ action: "implemented", notes: documentImplementationNotes })]),
        implementationEvidence: expect.arrayContaining([
          expect.objectContaining({
            linkType: "document", documentTitle: "Press PLC", documentRevisionId: revisionId,
            revision: 1, notes: documentImplementationNotes,
          }),
        ]),
      }),
    ]));
    const installKey = movementKey() + "-install";
    const installBody = { revisionId, result: "installed", notes: "Commissioned on site", idempotencyKey: installKey };
    const installation = await dynamicCall(serviceInstalls.POST, { id: serviceJobId }, {
      method: "POST", cookie: actors.viewer.cookie, body: installBody,
    });
    expect(installation.status).toBe(201);
    expect((await dynamicCall(serviceInstalls.POST, { id: serviceJobId }, {
      method: "POST", cookie: actors.viewer.cookie, body: installBody,
    })).status).toBe(200);
    expect((await testPool().query("SELECT count(*)::int AS n FROM field_program_installs WHERE service_job_id=$1", [serviceJobId])).rows[0].n).toBe(1);
    for (const cookie of [actors.viewer.cookie, actors.admin.cookie, actors.operator.cookie]) {
      expect((await dynamicCall(serviceInstalls.GET, { id: serviceJobId }, { cookie })).status).toBe(200);
    }
    const projectPlan = await dynamicCall(planning.GET, { id: projectId }, { cookie: actors.admin.cookie });
    expect(projectPlan.body.serviceJobs).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Commission controller", technician_name: expect.any(String) }),
    ]));
    expect(projectPlan.body.engineeringDocuments).toEqual(expect.arrayContaining([
      expect.objectContaining({ title: "Press PLC", kind: "plc" }),
    ]));
    const unassigned = await addResource("service", {
      project_id: projectId, asset_id: assetId, title: "Unassigned service visit",
    }, actors.admin.cookie);
    expect((await dynamicCall(serviceWorklog.GET, { id: unassigned.body.id }, { cookie: actors.viewer.cookie })).status).toBe(403);
    expect((await dynamicCall(serviceInstalls.GET, { id: unassigned.body.id }, { cookie: actors.viewer.cookie })).status).toBe(403);
    expect((await dynamicCall(planning.POST, { id: projectId }, {
      method: "POST", cookie: actors.operator.cookie,
      body: {
        action: "resource", userId: viewerId, discipline: "field_service", allocationPercent: "100",
        startsOn: "2026-02-01", endsOn: "2026-02-10",
      },
    })).status).toBe(201);
    const viewerProjectPlan = await dynamicCall(planning.GET, { id: projectId }, { cookie: actors.viewer.cookie });
    expect(viewerProjectPlan.status).toBe(200);
    expect((viewerProjectPlan.body.serviceJobs as Row[]).map((row) => row.id)).toEqual([serviceJobId]);
    const legacyServiceList = await dynamicCall(resources.GET, { resource: "service" }, { cookie: actors.viewer.cookie });
    expect((legacyServiceList.body.records as Row[]).map((row) => row.id)).toEqual([serviceJobId]);
    const legacyOverview = await call(overview.GET, { cookie: actors.viewer.cookie });
    expect((legacyOverview.body.service as Row[]).map((row) => row.id)).toEqual([serviceJobId]);
    expect((await dynamicCall(serviceInstalls.POST, { id: unassigned.body.id }, {
      method: "POST", cookie: actors.viewer.cookie,
      body: { ...installBody, idempotencyKey: movementKey() + "-unauthorized" },
    })).status).toBe(403);
  });

  it("replays concurrent Field Service updates once and preserves closure after a lost response", async () => {
    const post = (body: Record<string, unknown>, cookie = actors.viewer.cookie, id = serviceJobId) =>
      dynamicCall(serviceUpdates.POST, { id }, { method: "POST", cookie, body });
    const note = { updateType: "note", notes: "Technician recorded synthetic inspection results.", idempotencyKey: randomUUID() };
    const unassigned = await addResource("service", {
      project_id: projectId, asset_id: assetId, title: "Service retry authorization fixture",
    }, actors.admin.cookie);
    expect(unassigned.status).toBe(201);
    expect((await post(note, actors.viewer.cookie, unassigned.body.id)).status).toBe(403);
    expect(await post({ ...note, idempotencyKey: "short" })).toMatchObject({ status: 400, body: { code: "INVALID_KEY" } });
    const submissions = await Promise.all([post(note), post(note)]);
    expect(submissions.map(result => result.status).sort()).toEqual([200, 201]);
    const created = submissions.find(result => result.status === 201)!;
    expect(submissions.find(result => result.status === 200)?.body).toMatchObject({ id: created.body.id, replayed: true });
    expect(await post({ ...note, notes: "Different synthetic note" })).toMatchObject({ status: 409, body: { code: "KEY_REUSED" } });
    expect(await post(note, actors.operator.cookie)).toMatchObject({ status: 409, body: { code: "KEY_REUSED" } });

    const statusChange = (status: string) => ({ updateType: "status", status, notes: `Synthetic transition to ${status}`, idempotencyKey: randomUUID() });
    const complete = statusChange("completed");
    expect(await post(complete)).toMatchObject({ status: 409, body: { code: "INVALID_TRANSITION" } });
    for (const status of ["scheduled", "in_progress"]) expect((await post(statusChange(status))).status).toBe(201);
    const closed = await post(complete);
    expect(closed).toMatchObject({ status: 201, body: { status: "completed", replayed: false } });
    expect(await post(complete)).toMatchObject({ status: 200, body: { id: closed.body.id, status: "completed", replayed: true } });
    expect(await post({ ...note, idempotencyKey: randomUUID() })).toMatchObject({ status: 409, body: { code: "JOB_CLOSED" } });

    const worklog = await dynamicCall(serviceWorklog.GET, { id: serviceJobId }, { cookie: actors.viewer.cookie });
    expect(worklog.body.job).toMatchObject({ status: "completed" });
    expect(worklog.body.updates).toHaveLength(5);
    expect(worklog.body.parts).toMatchObject([
      { action:"returned",quantity:"1.000",sku:"P3-SERVICE-1" },
      { action:"used",quantity:"2.000",sku:"P3-SERVICE-1" },
    ]);
    expect(worklog.body.approvedPrograms).toContainEqual(expect.objectContaining({revision_id:revisionId,status:"approved"}));
    expect(worklog.body.installs).toMatchObject([{result:"installed",document_title:"Press PLC",revision:1}]);
    const auditEvents = await testPool().query<{ action: string; count: number }>(
      "SELECT action,count(*)::int AS count FROM audit_events WHERE entity_id=$1 AND action IN ('field_service.note','field_service.status') " +
        "GROUP BY action ORDER BY action", [serviceJobId],
    );
    expect(auditEvents.rows).toEqual([{ action: "field_service.note", count: 2 }, { action: "field_service.status", count: 3 }]);
  });

  it("serializes Field Service reassignment with an authorized worklog read", async () => {
    const { rows: [viewer] } = await testPool().query<{id:string}>("SELECT id FROM users WHERE email=$1",[actors.viewer.email]);
    const created = await addResource("service",{
      project_id:projectId,asset_id:assetId,title:"Worklog reassignment fixture",assigned_to:viewer.id,
    },actors.admin.cookie);
    expect(created.status).toBe(201);
    const id = String(created.body.id);
    const notes = "Private synthetic service history";
    expect((await dynamicCall(serviceUpdates.POST,{id},{
      method:"POST",cookie:actors.viewer.cookie,body:{updateType:"note",notes},
    })).status).toBe(201);
    const load = (cookie: string) => dynamicCall(serviceWorklog.GET,{id},{cookie});
    const barrier = await testPool().connect();
    const writer = await testPool().connect();
    let reading: ReturnType<typeof load> | undefined;
    let changing: Promise<unknown> | undefined;
    let reassignmentWaited = false;
    try {
      const { rows: [{pid:barrierPid}] } = await barrier.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
      const { rows: [{pid:writerPid}] } = await writer.query<{pid:number}>("SELECT pg_backend_pid() AS pid");
      await barrier.query("BEGIN; LOCK TABLE field_service_updates IN ACCESS EXCLUSIVE MODE");
      reading = load(actors.viewer.cookie);
      let readerPid: number | undefined;
      for (let attempt=0; attempt<60 && readerPid===undefined; attempt++) {
        const blocked = await testPool().query<{pid:number}>(
          "SELECT pid FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE '%field_service_updates%'",
          [barrierPid],
        );
        readerPid = blocked.rows[0]?.pid;
        if (readerPid === undefined) await pause(20);
      }
      expect(readerPid).toBeDefined();
      let assignmentFinished = false;
      changing = writer.query("UPDATE field_service_jobs SET assigned_to=$1 WHERE id=$2",[actors.admin.id,id])
        .then(() => { assignmentFinished = true; });
      for (let attempt=0; attempt<60 && !assignmentFinished && !reassignmentWaited; attempt++) {
        reassignmentWaited = (await testPool().query<{blocked:boolean}>(
          "SELECT $1=ANY(pg_blocking_pids($2)) AS blocked",[readerPid,writerPid],
        )).rows[0].blocked;
        if (!reassignmentWaited) await pause(20);
      }
    } finally {
      await barrier.query("ROLLBACK");
      barrier.release();
      await Promise.allSettled([reading,changing]);
      writer.release();
    }
    expect(reassignmentWaited).toBe(true);
    expect(await reading).toMatchObject({status:200,body:{updates:[expect.objectContaining({notes})]}});
    expect(await load(actors.viewer.cookie)).toMatchObject({status:403,body:{code:"FORBIDDEN"}});
    expect(await load(actors.admin.cookie)).toMatchObject({status:200,body:{updates:[expect.objectContaining({notes})]}});
  });
});
