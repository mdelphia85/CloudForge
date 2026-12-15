import "server-only";
import type { AuthenticatedUser } from "@/server/auth";
import { requireRole } from "@/server/auth";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import type { LicenseModule } from "@/server/licensing";
import { audit, shortText } from "@/server/operations";
import { matchOperationalQuestion, operationalReportEntitlements, operationalReportExamples, type OperationalAnswer } from "@/lib/operational-questions";
import { revalidateStaffOperation } from "@/server/tenant-context";

const statusQueries = {
  "maintenance-status": {
    table: "maintenance_work_orders", label: "Maintenance work orders", path: "/operations/equipment",
  },
  "service-status": {
    table: "field_service_jobs", label: "Field Service", path: "/operations/phase3#service",
  },
  "purchasing-status": {
    table: "purchase_orders", label: "Purchase orders", path: "/operations/phase3#purchasing",
  },
  "production-status": {
    table: "production_jobs", label: "Production orders", path: "/operations/phase3#production",
  },
} as const;

export function getOperationalQuestionExamples(user: AuthenticatedUser, modules: ReadonlySet<LicenseModule> | undefined) {
  requireRole(user,"admin","operator");
  return operationalReportExamples.filter(({id}) => !modules || modules.has(operationalReportEntitlements[id]));
}

export async function answerOperationalQuestion(
  request: Request, user: AuthenticatedUser, body: Record<string,unknown>,
): Promise<OperationalAnswer> {
  requireRole(user,"admin","operator");
  const report = matchOperationalQuestion(shortText(body.question,"Operational question",240));
  if (!report) throw new HttpError(422,"UNSUPPORTED_QUESTION","Choose a question supported by an operational report.");
  return inTransaction(async client => {
    await client.query("SET LOCAL statement_timeout = '2500ms'");
    const actor = await revalidateStaffOperation(client,request,user,operationalReportEntitlements[report]);
    requireRole(actor,"admin","operator");
    const { rows: [{ asOf }] } = await client.query<{asOf:Date}>('SELECT statement_timestamp() AS "asOf"');
    let counts: OperationalAnswer["counts"];
    let summary: Pick<OperationalAnswer,"title"|"definition"|"source">;
    if (report === "inventory-reorder") {
      ({rows: counts} = await client.query<OperationalAnswer["counts"][number]>(
        `SELECT 'At or below reorder point' AS category, count(*)::text AS count FROM (
           SELECT COALESCE(sum(s.on_hand),0)<=i.reorder_point AS low
           FROM inventory_items i LEFT JOIN inventory_stock s ON (s.organization_id,s.item_id)=(i.organization_id,i.id)
           WHERE i.organization_id=$1 AND i.is_active GROUP BY i.id
         ) item WHERE item.low HAVING count(*)>0`,
        [user.organizationId],
      ));
      summary = { title: "Inventory items at or below reorder point",
        definition: "Active inventory items whose total on-hand stock across bins is at or below the reorder point.",
        source: { label: "Inventory", path: "/" } };
    } else if (report === "maintenance-overdue") {
      ({rows: counts} = await client.query<OperationalAnswer["counts"][number]>(
        `SELECT status AS category,count(*)::text AS count FROM maintenance_work_orders
         WHERE organization_id=$1 AND due_at<$2
           AND status NOT IN ('completed','verified','closed','cancelled')
         GROUP BY status ORDER BY status`, [user.organizationId,asOf],
      ));
      summary = { title: "Overdue maintenance work orders",
        definition: "Work orders whose due time has passed and whose status is still open.",
        source: { label: "Equipment and Maintenance", path: "/operations/equipment" } };
    } else {
      const { table, label, path } = statusQueries[report];
      // Table names are selected only from the fixed report definitions.
      ({rows: counts} = await client.query<OperationalAnswer["counts"][number]>(
        `SELECT status AS category,count(*)::text AS count FROM ${table}
         WHERE organization_id=$1 GROUP BY status ORDER BY status`, [user.organizationId],
      ));
      summary = { title: label+" by status", definition: "Count of current records grouped by their recorded status.",
        source: { label, path } };
    }
    await audit(client,actor,"operations.report_question_viewed","organization",actor.organizationId,{report});
    return { report, ...summary, asOf: asOf.toISOString(), counts };
  }).catch(error => {
    if (typeof error==="object" && error!==null && "code" in error && error.code==="57014") {
      throw new HttpError(503,"REPORT_QUERY_TIMEOUT","This report timed out. Retry shortly.");
    }
    throw error;
  });
}
