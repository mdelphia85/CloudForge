import { requireUser } from "@/server/auth";
import { getDiagnosticSnapshot, requireDiagnosticsAccess } from "@/server/diagnostics";
import { requireUuid } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, context: Context) => {
  const user = await requireUser(request);
  requireDiagnosticsAccess(request, user);
  const id = requireUuid((await context.params).id, "Diagnostics request");
  const report = new URL(request.url).searchParams.get("report") === "true";
  const data = await getDiagnosticSnapshot(user, id, report);
  return Response.json(data, {
    headers: report ? { "Content-Disposition": `attachment; filename="diagnostics-${id}.json"`, "X-Content-Type-Options":"nosniff" } : {},
  });
});
