import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { purchaseOrderStatuses } from "@/lib/purchase-order-status";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { getPool, inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { revalidateStaffOperation } from "@/server/tenant-context";
import { audit, nonNegativeMoney, optionalDate, optionalText, positive, requireProject, requireUuid, shortText } from "./shared";

type PurchaseLineInput = { sku: string; quantity: string; unitPrice: string; projectId: string | null };

function parseLines(value: unknown): PurchaseLineInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw new HttpError(400, "INVALID_LINES", "A purchase order must contain 1 to 100 lines.");
  }
  return value.map((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new HttpError(400, "INVALID_LINE", "Each purchase order line must be an object.");
    }
    const line = entry as Record<string, unknown>;
    const sku = shortText(line.sku, "sku", 64).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)) {
      throw new HttpError(400, "INVALID_SKU", "Provide a valid inventory SKU.");
    }
    return {
      sku,
      quantity: positive(line.quantity, "quantity"),
      unitPrice: nonNegativeMoney(line.unitPrice ?? 0, "unitPrice"),
      projectId: line.projectId ? requireUuid(line.projectId, "projectId") : null,
    };
  });
}

export async function listSuppliers(user: AuthenticatedUser) {
  const result = await getPool().query(
    "SELECT id,code,name,contact_name AS \"contactName\",email,phone,lead_time_days AS \"leadTimeDays\",is_active AS \"isActive\", " +
      "extract(epoch FROM updated_at)::text AS revision " +
      "FROM suppliers WHERE organization_id=$1 ORDER BY is_active DESC,name,id",
    [user.organizationId],
  );
  return result.rows;
}

function supplierDetails(body: Record<string, unknown>) {
  const name = shortText(body.name, "name", 200);
  const contact = optionalText(body.contactName, "contactName", 160);
  const email = optionalText(body.email, "email", 254);
  const phone = optionalText(body.phone, "phone", 40);
  const leadTime = body.leadTimeDays === undefined ? 0 : Number(body.leadTimeDays);
  if (name.length < 2 || !Number.isInteger(leadTime) || leadTime < 0 || leadTime > 3650) {
    throw new HttpError(400, "INVALID_SUPPLIER", "Supplier name or lead time is invalid.");
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, "INVALID_EMAIL", "Provide a valid supplier email address.");
  }
  return [name, contact, email, phone, leadTime] as const;
}

export async function createSupplier(body: Record<string, unknown>, user: AuthenticatedUser) {
  const code = shortText(body.code, "code", 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(code)) {
    throw new HttpError(400, "INVALID_SUPPLIER", "Supplier code is invalid.");
  }
  const details = supplierDetails(body);
  return inTransaction(async (client) => {
    const result = await client.query<{ id: string }>(
      "INSERT INTO suppliers(code,name,contact_name,email,phone,lead_time_days,created_by) " +
        "VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [code, ...details, user.id],
    );
    await audit(client, user, "supplier.created", "supplier", result.rows[0].id, { code, name: details[0] });
    return { id: result.rows[0].id };
  });
}

export async function updateSupplier(id: string, body: Record<string, unknown>, user: AuthenticatedUser) {
  const details = supplierDetails(body);
  const revision = shortText(body.revision, "Supplier revision", 40);
  if (typeof body.isActive !== "boolean" || !/^\d{1,16}\.\d{6}$/.test(revision)) {
    throw new HttpError(400, "INVALID_SUPPLIER", "Supplier status or revision is invalid.");
  }
  return inTransaction(async client => {
    const { rows: [supplier] } = await client.query<{ code: string; revision: string }>(
      `UPDATE suppliers SET name=$4,contact_name=$5,email=$6,phone=$7,lead_time_days=$8,is_active=$9,
        updated_at=GREATEST(clock_timestamp(),updated_at+interval '1 microsecond')
        WHERE organization_id=$1 AND id=$2 AND extract(epoch FROM updated_at)::text=$3
        RETURNING code,extract(epoch FROM updated_at)::text AS revision`,
      [user.organizationId, id, revision, ...details, body.isActive],
    );
    if (!supplier) {
      const { rowCount } = await client.query("SELECT 1 FROM suppliers WHERE organization_id=$1 AND id=$2", [user.organizationId,id]);
      if (!rowCount) throw new HttpError(404, "SUPPLIER_NOT_FOUND", "Supplier not found.");
      throw new HttpError(409, "SUPPLIER_CHANGED", "This supplier changed. Refresh the list and reopen the supplier to review its current details.");
    }
    await audit(client, user, "supplier.updated", "supplier", id, { code: supplier.code, isActive: body.isActive });
    return { id, revision: supplier.revision };
  });
}

export async function listPurchaseOrders(user: AuthenticatedUser, search: URLSearchParams) {
  const number = search.get("number")?.trim().toUpperCase() ?? "";
  const status = search.get("status") ?? "";
  const rawLimit = search.get("limit") ?? "200";
  const limit = Number(rawLimit);
  if (number.length > 60 || !/^\d{1,3}$/.test(rawLimit) || limit < 1 || limit > 200 ||
      (status && !purchaseOrderStatuses.some(value => value === status))) {
    throw new HttpError(400, "INVALID_ORDER_FILTER", "Enter a valid purchase-order number, status and page size.");
  }
  const cursor = search.has("before") ? requireUuid(search.get("before"), "Order page") : null;
  const result = await getPool().query<{ id: string }>(
    `WITH page AS (
       SELECT po.* FROM purchase_orders po
       WHERE po.organization_id=$1 AND ($2='' OR strpos(po.po_number,$2)>0)
       AND ($3='' OR po.status=$3)
       AND ($4::uuid IS NULL OR (po.created_at,po.id) < (
         SELECT boundary.created_at,boundary.id FROM purchase_orders boundary
         WHERE boundary.organization_id=$1 AND boundary.id=$4
       ))
       ORDER BY po.created_at DESC,po.id DESC LIMIT $5
     )
     SELECT po.id,po.po_number AS "poNumber",po.status,po.order_date AS "orderDate",
       po.expected_delivery AS "expectedDelivery",po.notes,po.purchase_request_id AS "purchaseRequestId",
       s.name AS "supplierName",p.code AS "projectCode",COALESCE(lines.items,'[]'::jsonb) AS lines
     FROM page po JOIN suppliers s ON s.organization_id=po.organization_id AND s.id=po.supplier_id
     LEFT JOIN projects p ON p.organization_id=po.organization_id AND p.id=po.project_id
     LEFT JOIN LATERAL (
       SELECT jsonb_agg(jsonb_build_object('id',l.id,'sku',i.sku,'itemName',i.name,
         'orderedQty',l.ordered_qty::text,'receivedQty',l.received_qty::text,
         'unitPrice',l.unit_price::text,'projectId',l.project_id) ORDER BY l.line_number) AS items
       FROM purchase_order_lines l LEFT JOIN inventory_items i ON i.organization_id=l.organization_id AND i.id=l.item_id
       WHERE l.organization_id=po.organization_id AND l.purchase_order_id=po.id
     ) lines ON true ORDER BY po.created_at DESC,po.id DESC`,
    [user.organizationId, number, status, cursor, limit + 1],
  );
  const purchaseOrders = result.rows.slice(0, limit);
  return { purchaseOrders, nextCursor: result.rows.length > limit ? purchaseOrders.at(-1)!.id : null };
}

export async function createPurchaseOrder(body: Record<string, unknown>, user: AuthenticatedUser) {
  const poNumber = shortText(body.poNumber, "poNumber", 60).toUpperCase();
  const supplierId = requireUuid(body.supplierId, "supplierId");
  const proposedProjectId = body.projectId ? requireUuid(body.projectId, "projectId") : null;
  const purchaseRequestId = body.purchaseRequestId ? requireUuid(body.purchaseRequestId,"Purchase requisition") : null;
  const orderDate = optionalDate(body.orderDate, "orderDate");
  const expectedDelivery = optionalDate(body.expectedDelivery, "expectedDelivery");
  const notes = optionalText(body.notes, "notes", 2000);
  const manualLines = purchaseRequestId ? [] : parseLines(body.lines);
  if (purchaseRequestId && body.lines !== undefined) {
    throw new HttpError(400,"REQUISITION_ORDER_LINES","The item and quantity come from the purchase requisition.");
  }
  return inTransaction(async (client) => {
    let projectId = proposedProjectId;
    let lines = manualLines;
    let fingerprint: string | null = null;
    if (purchaseRequestId) {
      const { rows: [request] } = await client.query<{ sku: string; quantity: string; project_id: string | null; status: string }>(
        `SELECT i.sku,r.quantity::text,r.project_id,r.status
           FROM purchase_requests r JOIN inventory_items i ON i.organization_id=r.organization_id AND i.id=r.item_id
          WHERE r.organization_id=$1 AND r.id=$2 FOR UPDATE OF r`,[user.organizationId,purchaseRequestId],
      );
      if (!request) throw new HttpError(404,"REQUISITION_NOT_FOUND","Purchase requisition not found.");
      if (proposedProjectId && proposedProjectId !== request.project_id) {
        throw new HttpError(409,"REQUISITION_PROJECT_CONFLICT","The purchase order must use the requisition's project.");
      }
      projectId = request.project_id;
      const [whole,fraction = ""] = nonNegativeMoney(body.unitPrice ?? 0,"Unit price").split(".");
      const unitPrice = `${BigInt(whole)}.${fraction.padEnd(4,"0")}`;
      lines = [{ sku:request.sku,quantity:request.quantity,projectId,unitPrice }];
      fingerprint = createHash("sha256").update(JSON.stringify({poNumber,supplierId,projectId,orderDate,expectedDelivery,notes,lines})).digest("hex");
      const { rows: [prior] } = await client.query<{ id: string; purchase_request_order_sha256: string }>(
        `SELECT id,purchase_request_order_sha256 FROM purchase_orders
          WHERE organization_id=$1 AND purchase_request_id=$2 AND (status<>'cancelled' OR po_number=$3)
          ORDER BY (po_number=$3) DESC,created_at DESC LIMIT 1`, [user.organizationId,purchaseRequestId,poNumber],
      );
      if (prior) {
        if (prior.purchase_request_order_sha256 === fingerprint) return { id: prior.id, replayed: true };
        throw new HttpError(409,"REQUISITION_ORDER_EXISTS","A purchase order already uses this requisition or order number.");
      }
      if (request.status !== "requested") throw new HttpError(409,"REQUISITION_CLOSED","Only a requested requisition can create a purchase order.");
    }
    const supplier = await client.query("SELECT id FROM suppliers WHERE organization_id=$1 AND id=$2 AND is_active=true FOR SHARE",
      [user.organizationId,supplierId]);
    if (!supplier.rowCount) throw new HttpError(404, "SUPPLIER_NOT_FOUND", "An active supplier is required.");
    if (projectId) await requireProject(client, projectId);
    if (expectedDelivery && orderDate && expectedDelivery < orderDate) {
      throw new HttpError(400, "INVALID_DELIVERY_DATE", "Expected delivery cannot precede the order date.");
    }
    const order = await client.query<{ id: string }>(
      "INSERT INTO purchase_orders(po_number,supplier_id,project_id,order_date,expected_delivery,notes,created_by,purchase_request_id,purchase_request_order_sha256) " +
        "VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
      [poNumber, supplierId, projectId, orderDate, expectedDelivery, notes, user.id,purchaseRequestId,fingerprint],
    );
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const item = await client.query<{ id: string }>(
        "SELECT id FROM inventory_items WHERE sku=$1 AND is_active=true",
        [line.sku],
      );
      if (!item.rowCount) throw new HttpError(404, "ITEM_NOT_FOUND", `Inventory SKU ${line.sku} was not found or is inactive.`);
      const lineProject = line.projectId ?? projectId;
      if (lineProject) await requireProject(client, lineProject);
      await client.query(
        "INSERT INTO purchase_order_lines(purchase_order_id,line_number,item_id,project_id,ordered_qty,unit_price,expected_delivery) " +
          "VALUES($1,$2,$3,$4,$5,$6,$7)",
        [order.rows[0].id, index + 1, item.rows[0].id, lineProject, line.quantity, line.unitPrice, expectedDelivery],
      );
    }
    await audit(client, user, "purchase_order.created", "purchase_order", order.rows[0].id, {
      poNumber, supplierId, projectId, purchaseRequestId, lineCount: lines.length,
    });
    return { id: order.rows[0].id, replayed: false };
  });
}

async function syncPurchaseRequest(client: PoolClient, user: AuthenticatedUser, orderId: string, requestId: string | null, status: "requested" | "ordered" | "received") {
  if (!requestId) return;
  const result = await client.query(
    `UPDATE purchase_requests SET status=$3,updated_at=now()
      WHERE organization_id=$1 AND id=$2 AND status IS DISTINCT FROM $3`, [user.organizationId,requestId,status],
  );
  if (result.rowCount) {
    await audit(client,user,"purchase_request.order_status_changed","purchase_request",requestId,{orderId,status});
  }
}

export async function updatePurchaseOrderStatus(
  orderId: string,
  next: unknown,
  user: AuthenticatedUser,
) {
  if (next !== "submitted" && next !== "ordered" && next !== "cancelled") {
    throw new HttpError(400, "INVALID_STATUS", "Choose submitted, ordered, or cancelled.");
  }
  return inTransaction(async (client) => {
    const order = await client.query<{ status: string; purchase_request_id: string | null }>(
      "SELECT status,purchase_request_id FROM purchase_orders WHERE id=$1 FOR UPDATE",
      [orderId],
    );
    if (!order.rowCount) throw new HttpError(404, "NOT_FOUND", "Purchase order not found.");
    const current = order.rows[0].status;
    const allowed: Record<string, string[]> = {
      draft: ["submitted", "cancelled"],
      submitted: ["ordered", "cancelled"],
      ordered: ["cancelled"],
    };
    if (!allowed[current]?.includes(next)) {
      throw new HttpError(409, "INVALID_TRANSITION", `Purchase order cannot change from ${current} to ${next}.`);
    }
    if (next === "cancelled") {
      const received = await client.query("SELECT 1 FROM purchase_order_lines WHERE purchase_order_id=$1 AND received_qty>0", [orderId]);
      if (received.rowCount) throw new HttpError(409, "ALREADY_RECEIVED", "Orders with received items cannot be cancelled.");
    }
    await client.query("UPDATE purchase_orders SET status=$2,updated_at=now() WHERE id=$1", [orderId, next]);
    if (next === "ordered" || next === "cancelled") {
      await syncPurchaseRequest(client,user,orderId,order.rows[0].purchase_request_id,next === "ordered" ? "ordered" : "requested");
    }
    await audit(client, user, "purchase_order.status_changed", "purchase_order", orderId, { from: current, to: next });
    return { id: orderId, status: next };
  });
}

export async function receivePurchaseOrderLine(
  orderId: string,
  body: Record<string, unknown>,
  requestedBy: AuthenticatedUser,
  request: Request,
) {
  const lineId = requireUuid(body.lineId, "lineId");
  const quantity = positive(body.quantity, "quantity");
  const location = shortText(body.location, "location", 160);
  const bin = shortText(body.bin, "bin", 100);
  const key = shortText(body.idempotencyKey, "idempotencyKey", 128);
  const authorizeOverage = body.authorizeOverage === true;
  if (key.length < 8) throw new HttpError(400, "INVALID_KEY", "An idempotency key of at least 8 characters is required.");
  return inTransaction(async (client) => {
    const user = await revalidateStaffOperation(client, request, requestedBy, "purchasing", "inventory");
    requireRole(user, "admin", "operator");
    if (authorizeOverage && user.role !== "admin") {
      throw new HttpError(403, "FORBIDDEN", "Only an administrator can authorize a receipt overage.");
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`purchase-receipt:${user.organizationId}:${key}`]);
    const previous = await client.query<{
      id: string; purchase_order_line_id: string; purchase_order_id: string; location: string; bin: string;
      quantity_matches: boolean; overage_authorized: boolean;
    }>(
      "SELECT r.id,r.purchase_order_line_id,l.purchase_order_id,r.location,r.bin," +
        "r.quantity=$3::numeric AS quantity_matches,r.overage_authorized_by IS NOT NULL AS overage_authorized " +
        "FROM purchase_receipts r JOIN purchase_order_lines l ON l.id=r.purchase_order_line_id WHERE r.idempotency_key=$1 AND r.organization_id=$2",
      [key,user.organizationId,quantity],
    );
    if (previous.rowCount) {
      const row = previous.rows[0];
      if (row.purchase_order_id !== orderId || row.purchase_order_line_id !== lineId || !row.quantity_matches ||
          row.location !== location || row.bin !== bin || row.overage_authorized !== authorizeOverage) {
        throw new HttpError(409, "KEY_REUSED", "The receipt idempotency key was already used for different details.");
      }
      return { id: row.id, replayed: true };
    }
    const line = await client.query<{
      id: string; status: string; item_id: string; ordered_qty: string; received_qty: string;
      unit_price: string; project_id: string | null; po_id: string; po_number: string; purchase_request_id: string | null; maintenance_work_order_id: string | null;
    }>(
      "SELECT l.id,po.status,l.item_id,l.ordered_qty::text,l.received_qty::text,l.unit_price::text,l.project_id, " +
        "po.id AS po_id,po.po_number,po.purchase_request_id,r.maintenance_work_order_id FROM purchase_order_lines l " +
        "JOIN purchase_orders po ON po.id=l.purchase_order_id " +
        "LEFT JOIN purchase_requests r ON r.organization_id=po.organization_id AND r.id=po.purchase_request_id " +
        "WHERE l.id=$1 AND po.id=$2 FOR UPDATE OF l,po",
      [lineId, orderId],
    );
    if (!line.rowCount) throw new HttpError(404, "LINE_NOT_FOUND", "Purchase order line not found.");
    const row = line.rows[0];
    if (!["submitted", "ordered", "partially_received"].includes(row.status)) {
      throw new HttpError(409, "INVALID_STATUS", "This purchase order is not open for receiving.");
    }
    const amount = await client.query<{ within_order: boolean }>(
      "SELECT $1::numeric+$2::numeric <= $3::numeric AS within_order",
      [row.received_qty, quantity, row.ordered_qty],
    );
    if (!amount.rows[0].within_order && !authorizeOverage) {
      throw new HttpError(409, "RECEIPT_OVERAGE", "Receipt exceeds the ordered quantity; administrator authorization is required.");
    }
    const stock = await client.query(
      "INSERT INTO inventory_stock(item_id,location,bin,on_hand,updated_by) VALUES($1,$2,$3,$4,$5) " +
        "ON CONFLICT(item_id,location,bin) DO UPDATE SET on_hand=inventory_stock.on_hand+EXCLUDED.on_hand,updated_at=now(),updated_by=EXCLUDED.updated_by " +
        "WHERE inventory_stock.on_hand+EXCLUDED.on_hand<1000000000000",
      [row.item_id, location, bin, quantity, user.id],
    );
    if (!stock.rowCount) throw new HttpError(409,"STOCK_LIMIT_EXCEEDED","The location and bin cannot hold the resulting quantity.");
    const movement = await client.query<{ id: string }>(
      "INSERT INTO inventory_movements(item_id,movement_type,quantity_delta,to_location,to_bin,reference,actor_user_id,idempotency_key) " +
        "VALUES($1,'receipt',$2::numeric,$3,$4,$5,$6,$7) RETURNING id",
      [row.item_id, quantity, location, bin, `PO ${row.po_number}`, user.id, `po-receipt:${key}`],
    );
    const receipt = await client.query<{ id: string }>(
      "INSERT INTO purchase_receipts(purchase_order_line_id,quantity,location,bin,inventory_movement_id,idempotency_key,overage_authorized_by,received_by) " +
        "VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
      [lineId, quantity, location, bin, movement.rows[0].id, key, authorizeOverage ? user.id : null, user.id],
    );
    const received = await client.query(
      "UPDATE purchase_order_lines SET received_qty=received_qty+$2::numeric WHERE id=$1 AND received_qty+$2::numeric<1000000000000",
      [lineId, quantity],
    );
    if (!received.rowCount) throw new HttpError(409,"RECEIPT_LIMIT_EXCEEDED","The purchase order line cannot record the resulting quantity.");
    const pending = await client.query(
      "SELECT 1 FROM purchase_order_lines WHERE purchase_order_id=$1 AND received_qty<ordered_qty LIMIT 1",
      [orderId],
    );
    const status = pending.rowCount ? "partially_received" : "received";
    await client.query("UPDATE purchase_orders SET status=$2,updated_at=now() WHERE id=$1", [orderId, status]);
    await syncPurchaseRequest(client,user,orderId,row.purchase_request_id,status === "received" ? "received" : "ordered");
    // A maintenance receipt replenishes inventory. Its project material cost
    // accrues in the maintenance ledger when the spare is issued.
    if (row.project_id && !row.maintenance_work_order_id) {
      await client.query(
        "INSERT INTO project_cost_entries(project_id,cost_type,description,source,unit,quantity,actual_unit_cost,source_reference,created_by) " +
          "SELECT $1,'material',i.name,'purchase_order',i.unit,$2::numeric,$3::numeric,$4,$5 FROM inventory_items i WHERE i.id=$6",
        [row.project_id, quantity, row.unit_price, `PO ${row.po_number}`, user.id, row.item_id],
      );
    }
    await audit(client, user, "purchase_order.received", "purchase_order", orderId, {
      lineId, receiptId: receipt.rows[0].id, quantity, location, bin, overageAuthorized: authorizeOverage,
    });
    await audit(client, user, "inventory.receipt", "inventory_item", row.item_id, { purchaseOrder: orderId, quantity, location, bin });
    return { id: receipt.rows[0].id, status, replayed: false };
  });
}
