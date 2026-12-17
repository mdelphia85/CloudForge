import "server-only";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { getPool, inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import type { AuthenticatedUser } from "@/server/auth";
import { deductAvailableStock } from "@/server/inventory-allocation";
import { evaluateAutoReorder } from "@/server/auto-reorder";

export type InventoryItem = {
  sku: string;
  name: string;
  category: string;
  location: string;
  bin: string;
  onHand: string;
  reorder: string;
  totalOnHand: string;
  autoReorderEnabled: boolean;
  autoReorderQuantity: string;
  unit: string;
  state: "Healthy" | "Low stock" | "Out of stock";
  updated: string;
};

export type ItemInput = {
  sku: string;
  name: string;
  category: string;
  location: string;
  bin: string;
  onHand: string;
  reorder: string;
  unit: string;
};

export type MovementInput = {
  type: "receipt" | "issue" | "transfer" | "count";
  sku: string;
  quantity: string;
  location?: string;
  bin?: string;
  sourceLocation?: string;
  sourceBin?: string;
  destinationLocation?: string;
  destinationBin?: string;
  reference?: string;
  idempotencyKey: string;
};

const numericPattern = /^\d{1,12}(?:\.\d{1,3})?$/;
const text = (value: unknown, max: number) =>
  typeof value === "string" && value.trim().length > 0 && value.trim().length <= max
    ? value.trim()
    : null;

export function parseItemInput(value: Record<string, unknown>): ItemInput {
  const sku = text(value.sku, 64)?.toUpperCase();
  const name = text(value.name, 200);
  const category = text(value.category, 100);
  const location = text(value.location, 160);
  const bin = text(value.bin, 100);
  const unit = text(value.unit, 32);
  const onHand = typeof value.onHand === "string" || typeof value.onHand === "number" ? String(value.onHand) : "";
  const reorder = typeof value.reorder === "string" || typeof value.reorder === "number" ? String(value.reorder) : "";

  if (!sku || !/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)
    || !name || !category || !location || !bin || !unit
    || !numericPattern.test(onHand) || !numericPattern.test(reorder)) {
    throw new HttpError(400, "INVALID_ITEM", "Provide a valid SKU, item details, location, bin, unit, and non-negative quantities (up to 3 decimal places).");
  }
  return { sku, name, category, location, bin, unit, onHand, reorder };
}

export function parseMovementInput(
  value: Record<string, unknown>,
  idempotencyKey: string | null,
): MovementInput {
  const type = value.type;
  const sku = text(value.sku, 64)?.toUpperCase();
  const quantity = typeof value.quantity === "string" || typeof value.quantity === "number" ? String(value.quantity) : "";
  const key = idempotencyKey ?? text(value.idempotencyKey, 128);

  if (!["receipt", "issue", "transfer", "count"].includes(String(type))
    || !sku || !/^[A-Z0-9][A-Z0-9._-]{0,63}$/.test(sku)
    || !numericPattern.test(quantity)
    || !key || key.length < 8 || key.length > 128) {
    throw new HttpError(400, "INVALID_MOVEMENT", "Provide a valid movement type, SKU, quantity, and idempotency key.");
  }

  const fields = {
    location: text(value.location, 160) ?? undefined,
    bin: text(value.bin, 100) ?? undefined,
    sourceLocation: text(value.sourceLocation, 160) ?? undefined,
    sourceBin: text(value.sourceBin, 100) ?? undefined,
    destinationLocation: text(value.destinationLocation, 160) ?? undefined,
    destinationBin: text(value.destinationBin, 100) ?? undefined,
    reference: text(value.reference, 160) ?? undefined,
  };
  if (type === "transfer" && (!fields.sourceLocation || !fields.sourceBin || !fields.destinationLocation || !fields.destinationBin)) {
    throw new HttpError(400, "INVALID_MOVEMENT", "Transfers require source and destination locations and bins.");
  }
  if (type === "transfer" && fields.sourceLocation === fields.destinationLocation && fields.sourceBin === fields.destinationBin) {
    throw new HttpError(400, "INVALID_MOVEMENT", "Transfer source and destination must be different.");
  }
  if ((type === "receipt" || type === "count") && (!fields.location || !fields.bin)) {
    throw new HttpError(400, "INVALID_MOVEMENT", "Receipts and counts require a location and bin.");
  }
  if (type === "issue" && (!fields.sourceLocation || !fields.sourceBin)) {
    throw new HttpError(400, "INVALID_MOVEMENT", "Issues require a source location and bin.");
  }
  if (type !== "count" && Number(quantity) <= 0) {
    throw new HttpError(400, "INVALID_MOVEMENT", "Movement quantity must be greater than zero.");
  }
  return { type: type as MovementInput["type"], sku, quantity, idempotencyKey: key, ...fields };
}

export async function listInventory(user: AuthenticatedUser): Promise<InventoryItem[]> {
  const result = await getPool().query<InventoryItem>({
    name: process.env.DATABASE_PREPARE_READS === "true" ? "cloudforge-inventory-list" : undefined,
    text: `SELECT i.sku, i.name, i.category, s.location, s.bin,
            s.on_hand::text AS "onHand", i.reorder_point::text AS reorder, i.unit,
            i.auto_reorder_enabled AS "autoReorderEnabled",
            i.auto_reorder_quantity::text AS "autoReorderQuantity",
            COALESCE(SUM(s.on_hand) OVER (PARTITION BY i.organization_id, i.id),0)::text AS "totalOnHand",
            CASE WHEN s.on_hand = 0 THEN 'Out of stock'
                 WHEN s.on_hand <= i.reorder_point THEN 'Low stock'
                 ELSE 'Healthy' END AS state,
            floor(extract(epoch FROM s.updated_at) * 1000)::text AS updated
       FROM inventory_stock s
       JOIN inventory_items i ON i.id = s.item_id
      WHERE i.organization_id=$1 AND s.organization_id=$1
      ORDER BY i.name, s.location, s.bin`,
    values: [user.organizationId],
  });
  return result.rows;
}

export async function createInventoryItem(input: ItemInput, user: AuthenticatedUser): Promise<void> {
  await inTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO inventory_items (organization_id, sku, name, category, unit, reorder_point, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [user.organizationId, input.sku, input.name, input.category, input.unit, input.reorder, user.id],
    );
    const itemId = inserted.rows[0].id;
    await client.query(
      `INSERT INTO inventory_stock (organization_id,item_id, location, bin, on_hand, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [user.organizationId,itemId, input.location, input.bin, input.onHand, user.id],
    );
    if (Number(input.onHand) > 0) {
      await client.query(
        `INSERT INTO inventory_movements
          (organization_id,item_id, movement_type, quantity_delta, to_location, to_bin, reference, actor_user_id, idempotency_key)
         VALUES ($1,$2, 'opening', $3, $4, $5, 'Opening balance', $6, $7)`,
        [user.organizationId,itemId, input.onHand, input.location, input.bin, user.id, randomUUID()],
      );
    }
    await writeAudit(client, user.id, user.organizationId, "inventory.item.created", "inventory_item", itemId, { sku: input.sku });
  });
}

export async function createMovement(input: MovementInput, user: AuthenticatedUser): Promise<void> {
  await inTransaction(async (client) => {
    const itemResult = await client.query<{ id: string }>(
      "SELECT id FROM inventory_items WHERE sku = $1 AND organization_id=$2 AND is_active = true FOR UPDATE",
      [input.sku,user.organizationId],
    );
    const itemId = itemResult.rows[0]?.id;
    if (!itemId) throw new HttpError(404, "ITEM_NOT_FOUND", "Inventory item was not found.");

    let delta = input.quantity;
    const fromLocation = input.sourceLocation;
    const fromBin = input.sourceBin;
    let toLocation = input.location;
    let toBin = input.bin;

    if (input.type === "receipt") {
      await client.query(
        `INSERT INTO inventory_stock (organization_id,item_id, location, bin, on_hand, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (item_id, location, bin)
         DO UPDATE SET on_hand = inventory_stock.on_hand + EXCLUDED.on_hand,
                       updated_at = now(), updated_by = EXCLUDED.updated_by`,
        [user.organizationId,itemId, input.location, input.bin, input.quantity, user.id],
      );
    } else if (input.type === "issue" || input.type === "transfer") {
      await deductAvailableStock(
        client,
        itemId,
        input.sourceLocation!,
        input.sourceBin!,
        input.quantity,
        user.id,
      );
      delta = `-${input.quantity}`;
      if (input.type === "transfer") {
        await client.query(
          `INSERT INTO inventory_stock (organization_id,item_id, location, bin, on_hand, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (item_id, location, bin)
           DO UPDATE SET on_hand = inventory_stock.on_hand + EXCLUDED.on_hand,
                         updated_at = now(), updated_by = EXCLUDED.updated_by`,
          [user.organizationId,itemId, input.destinationLocation, input.destinationBin, input.quantity, user.id],
        );
        toLocation = input.destinationLocation;
        toBin = input.destinationBin;
      } else {
        toLocation = undefined;
        toBin = undefined;
      }
    } else {
      const currentBalance = await client.query<{ onHand: string }>(
        `SELECT on_hand::text AS "onHand" FROM inventory_stock
          WHERE item_id = $1 AND location = $2 AND bin = $3 AND organization_id=$4 FOR UPDATE`,
        [itemId, input.location, input.bin,user.organizationId],
      );
      if (currentBalance.rowCount !== 1) {
        throw new HttpError(404, "STOCK_NOT_FOUND", "No stock balance exists at that location and bin.");
      }
      const reservations = await client.query<{ sufficient: boolean }>(
        "SELECT $1::numeric >= COALESCE(SUM(quantity-consumed_qty),0) AS sufficient " +
          "FROM inventory_reservations WHERE item_id=$2 AND location=$3 AND bin=$4 AND organization_id=$5 AND status='reserved'",
        [input.quantity, itemId, input.location, input.bin,user.organizationId],
      );
      if (!reservations.rows[0].sufficient) {
        throw new HttpError(409, "COUNT_BELOW_RESERVED", "A count cannot reduce stock below active reservations.");
      }
      await client.query(
        `UPDATE inventory_stock
            SET on_hand = $1, updated_at = now(), updated_by = $2
          WHERE item_id = $3 AND location = $4 AND bin = $5 AND organization_id=$6`,
        [input.quantity, user.id, itemId, input.location, input.bin,user.organizationId],
      );
      const change = await client.query<{ delta: string }>(
        "SELECT ($1::numeric - $2::numeric)::text AS delta",
        [input.quantity, currentBalance.rows[0].onHand],
      );
      delta = change.rows[0].delta;
    }

    await client.query(
      `INSERT INTO inventory_movements
        (organization_id,item_id, movement_type, quantity_delta, from_location, from_bin, to_location, to_bin,
         reference, actor_user_id, idempotency_key)
       VALUES ($1,$2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [user.organizationId,itemId, input.type, delta, fromLocation, fromBin, toLocation, toBin, input.reference ?? null, user.id, input.idempotencyKey],
    );
    await evaluateAutoReorder(client,user.organizationId,itemId,user.id);
    await writeAudit(client, user.id, user.organizationId, `inventory.${input.type}`, "inventory_item", itemId, {
      sku: input.sku,
      quantityDelta: delta,
      fromLocation,
      fromBin,
      toLocation,
      toBin,
    });
  });
}

export async function listMovements(sku: string, user: AuthenticatedUser) {
  const result = await getPool().query(
    `SELECT m.movement_type AS type, m.quantity_delta::text AS "quantityDelta",
            m.from_location AS "fromLocation", m.from_bin AS "fromBin",
            m.to_location AS "toLocation", m.to_bin AS "toBin",
            m.reference, floor(extract(epoch FROM m.created_at) * 1000)::text AS "createdAt",
            u.display_name AS "actorName"
       FROM inventory_movements m
       JOIN inventory_items i ON i.id = m.item_id
       JOIN users u ON u.id = m.actor_user_id
      WHERE i.sku = $1 AND i.organization_id=$2 AND m.organization_id=$2
      ORDER BY m.created_at DESC
      LIMIT 50`,
    [sku,user.organizationId],
  );
  return result.rows;
}

async function writeAudit(
  client: PoolClient,
  actorId: string,
  organizationId: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO audit_events (actor_user_id, organization_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actorId, organizationId, action, entityType, entityId, JSON.stringify(details)],
  );
}
