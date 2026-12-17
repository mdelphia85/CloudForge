import { requireUser } from "@/server/auth";
import { decidePortalQuote, getPortalQuotes } from "@/server/customer-portal";
import { readJson, requireSameOrigin } from "@/server/errors";
import { withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request =>
  Response.json(await getPortalQuotes(request, await requireUser(request,"customer"), new URL(request.url).searchParams.get("after"))), "customer");

export const POST = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  return Response.json(await decidePortalQuote(request, await requireUser(request,"customer"), await readJson(request)));
}, "customer");
