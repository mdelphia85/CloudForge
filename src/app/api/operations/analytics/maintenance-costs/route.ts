import { requireUser } from "@/server/auth";
import { HttpError } from "@/server/errors";
import { maintenanceCostCsv, maintenanceCostReport } from "@/server/phase4/cost-report";
import { withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request => {
  const report = await maintenanceCostReport(await requireUser(request), new URL(request.url).searchParams).catch((error: unknown) => {
    if (error && typeof error === "object" && "code" in error && error.code === "57014") {
      throw new HttpError(503, "COST_REPORT_TIMED_OUT", "The ledger query timed out. Choose a shorter date range and retry.");
    }
    throw error;
  });
  if (report.format === "csv") {
    return new Response(maintenanceCostCsv(report.entries), { headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": "attachment; filename=cloudforge-maintenance-costs.csv",
      "Cache-Control": "private, no-store",
    } });
  }
  return Response.json(report);
});
