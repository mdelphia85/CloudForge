import { requireUser } from "@/server/auth";
import { getPortal, submitPortalRequest } from "@/server/customer-portal";
import { readJson, requireSameOrigin } from "@/server/errors";
import { operationsError } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request =>
  Response.json(await getPortal(await requireUser(request,"customer"),new URL(request.url).searchParams.get("agreementsAfter"),request)), "customer");

export const POST = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  try {
    const user = await requireUser(request,"customer");
    return Response.json(await submitPortalRequest(request, user, await readJson(request)),{status:201});
  } catch (error) {
    throw operationsError(error);
  }
}, "customer");
