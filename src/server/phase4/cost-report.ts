import "server-only";
import type { AuthenticatedUser } from "@/server/auth";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { audit, parseDate, requireAssetAccess, requireOperationsRole, requireUuid } from "./shared";

type CostEntry = {
  id: string;
  workOrderId: string;
  workOrder: string;
  category: "material" | "labor" | "other";
  description: string;
  amount: string;
  postedAt: string;
};

type CostReport = {
  count: number;
  total: string;
  material: string;
  labor: string;
  other: string;
  entries: CostEntry[];
};

export async function maintenanceCostReport(user: AuthenticatedUser, filters: URLSearchParams) {
  requireOperationsRole(user);
  const assetId = requireUuid(filters.get("assetId"), "Equipment");
  const from = parseDate(filters.get("from"), "Start date");
  const through = parseDate(filters.get("through"), "End date");
  if (!from || !through || from > through || Date.parse(through) - Date.parse(from) >= 366 * 86_400_000) {
    throw new HttpError(400, "INVALID_COST_WINDOW", "Choose an inclusive date range of up to 366 days.");
  }
  const format = filters.get("format") ?? "json";
  if (format !== "json" && format !== "csv") throw new HttpError(400, "INVALID_FORMAT", "Choose JSON or CSV.");
  const limit = format === "csv" ? 10_000 : 100;
  const report = await inTransaction(async client => {
    await requireAssetAccess(client, assetId, user);
    await client.query("SET LOCAL statement_timeout = '4s'");
    const result = await client.query<CostReport>(
      `WITH ledger AS MATERIALIZED (
         SELECT c.id, m.id AS "workOrderId", m.title AS "workOrder", c.cost_type AS category,
                c.description, c.amount, c.created_at AS "postedAt"
         FROM maintenance_work_order_cost_events c JOIN maintenance_work_orders m
           ON (m.organization_id,m.id)=(c.organization_id,c.work_order_id)
         WHERE c.organization_id=$1 AND m.asset_id=$2
           AND c.created_at >= ($3::date::timestamp AT TIME ZONE 'UTC')
           AND c.created_at < (($4::date+1)::timestamp AT TIME ZONE 'UTC')
       ), totals AS (
         SELECT count(*)::int AS count, coalesce(sum(amount),0)::text AS total,
                coalesce(sum(amount) FILTER (WHERE category='material'),0)::text AS material,
                coalesce(sum(amount) FILTER (WHERE category='labor'),0)::text AS labor,
                coalesce(sum(amount) FILTER (WHERE category='other'),0)::text AS other
         FROM ledger
       ) SELECT totals.*,
         CASE WHEN $6::boolean AND totals.count>$5 THEN '[]'::jsonb ELSE coalesce((
           SELECT jsonb_agg(entry ORDER BY entry."postedAt" DESC,entry.id DESC) FROM (
             SELECT id,"workOrderId","workOrder",category,description,amount::text,
                    to_char("postedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "postedAt"
             FROM ledger ORDER BY ledger."postedAt" DESC,id DESC LIMIT $5
           ) entry
         ),'[]'::jsonb) END AS entries FROM totals`,
      [user.organizationId, assetId, from, through, limit, format === "csv"],
    );
    const data = result.rows[0];
    if (format === "csv") {
      if (data.count > limit) throw new HttpError(422, "COST_EXPORT_TOO_LARGE", "Select a shorter date range to export up to 10,000 ledger entries.");
      await audit(client, user, "maintenance.costs.exported", "engineering_asset", assetId, { from, through, count: data.count });
    }
    return data;
  });
  return { format, from, through, ...report };
}

function csvText(value: string) {
  // Keep pasted ledger text from executing as a formula in spreadsheets.
  const safe = /^\s*[=+\-@]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function maintenanceCostCsv(entries: CostEntry[]) {
  const rows = entries.map(entry => [entry.id, entry.workOrderId, csvText(entry.workOrder), entry.category,
    csvText(entry.description), entry.amount, entry.postedAt].join(","));
  return ["Ledger entry ID,Work order ID,Work order,Category,Description,Amount,Posted at (UTC)", ...rows].join("\r\n") + "\r\n";
}
