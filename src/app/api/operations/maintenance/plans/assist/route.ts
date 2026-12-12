import { requireUser } from "@/server/auth";
import { readJson, requireSameOrigin } from "@/server/errors";
import { suggestSopSteps } from "@/server/sop-drafting";
import { withOrganizationRoute } from "@/server/tenant-context";

export const POST = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  return Response.json(await suggestSopSteps(request, await requireUser(request), await readJson(request), "maintenance"));
}, "staff", "engineering");
