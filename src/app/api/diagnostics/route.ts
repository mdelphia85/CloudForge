import { requireUser } from "@/server/auth";
import { readJson, requireSameOrigin } from "@/server/errors";
import { changeDiagnostics, listDiagnostics, requireDiagnosticsAccess } from "@/server/diagnostics";
import { withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request => {
  const user = await requireUser(request);
  requireDiagnosticsAccess(request, user);
  return Response.json(await listDiagnostics(user));
});

export const POST = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  const user = await requireUser(request);
  requireDiagnosticsAccess(request, user);
  const body = await readJson(request);
  return Response.json(await changeDiagnostics(user, body), { status: body.action === "request" ? 201 : 200 });
});
