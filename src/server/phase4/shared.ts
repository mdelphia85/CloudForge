import "server-only";
import type { PoolClient } from "pg";
import type { AuthenticatedUser } from "@/server/auth";
import { requireRole } from "@/server/auth";
import { HttpError } from "@/server/errors";
import { audit, positive, requireUuid, shortText } from "@/server/phase3/shared";

export { audit, positive, requireUuid, shortText };

export function requireOperationsRole(user: AuthenticatedUser): void {
  requireRole(user, "admin", "operator");
}

export function optionalText(value: unknown, name: string, maximum: number): string {
  if (value === undefined || value === null || value === "") return "";
  return shortText(value, name, maximum);
}

export function requiredText(value: unknown, name: string, maximum: number): string {
  return shortText(value, name, maximum);
}

export function parseDate(value: unknown, name: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      Number.isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, "INVALID_DATE", `${name} must be a valid YYYY-MM-DD date.`);
  }
  return value;
}

export function parseTimestamp(value: unknown, name: string): Date {
  if (typeof value !== "string") {
    throw new HttpError(400, "INVALID_TIMESTAMP", `${name} must be an ISO 8601 timestamp.`);
  }
  const timestamp = value.match(/^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/i);
  if (!timestamp || value.length > 40 || Number.isNaN(Date.parse(value)) ||
      new Date(`${timestamp[1]}T00:00:00.000Z`).toISOString().slice(0,10) !== timestamp[1]) {
    throw new HttpError(400, "INVALID_TIMESTAMP", `${name} must be an ISO 8601 timestamp.`);
  }
  const parsed = new Date(value);
  return parsed;
}

export function parsePriority(value: unknown): "low" | "normal" | "high" | "critical" {
  if (value === undefined || value === null || value === "") return "normal";
  if (value === "low" || value === "normal" || value === "high" || value === "critical") return value;
  throw new HttpError(400, "INVALID_PRIORITY", "Choose low, normal, high, or critical.");
}

export function assetViewerScope(asset: string, user: string) {
  return `(EXISTS (SELECT 1 FROM projects p
      WHERE p.organization_id=${asset}.organization_id AND p.id=${asset}.project_id AND p.created_by=${user})
    OR EXISTS (SELECT 1 FROM project_resources r
      WHERE r.organization_id=${asset}.organization_id AND r.project_id=${asset}.project_id AND r.user_id=${user})
    OR EXISTS (SELECT 1 FROM field_service_jobs s
      WHERE s.organization_id=${asset}.organization_id AND s.asset_id=${asset}.id AND s.assigned_to=${user})
    OR EXISTS (SELECT 1 FROM maintenance_work_orders m
      WHERE m.organization_id=${asset}.organization_id AND m.asset_id=${asset}.id AND m.assigned_to=${user}))`;
}

export async function requireAssetAccess(
  client: PoolClient,
  assetId: string,
  user: AuthenticatedUser,
  lock = false,
) {
  const result = await client.query<{
    id: string;
    project_id: string | null;
    status: string;
    customer_site: string;
    created_at: Date;
    allowed: boolean;
  }>(
    `SELECT a.id,a.project_id,a.status,a.customer_site,a.created_at,
      CASE WHEN $3='viewer' THEN ${assetViewerScope("a", "$4")} ELSE true END AS allowed
      FROM engineering_assets a WHERE a.id=$1 AND a.organization_id=$2${lock ? " FOR UPDATE OF a" : ""}`,
    [assetId,user.organizationId,user.role,user.id],
  );
  if (!result.rowCount) throw new HttpError(404, "EQUIPMENT_NOT_FOUND", "Equipment not found.");
  const { allowed, ...asset } = result.rows[0];
  if (!allowed) {
    throw new HttpError(403, "FORBIDDEN", "You are not assigned to this equipment or its project.");
  }
  return asset;
}

export function idempotencyKey(value: unknown): string {
  const key = shortText(value, "idempotencyKey", 128);
  if (key.length < 8) throw new HttpError(400, "INVALID_KEY", "An idempotency key of at least 8 characters is required.");
  return key;
}
