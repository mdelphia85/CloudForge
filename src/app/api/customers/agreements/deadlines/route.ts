import { requireUser } from "@/server/auth";
import { acknowledgeAgreementDeadline, listAgreementDeadlines } from "@/server/customer-agreement-deadlines";
import { readJson, requireSameOrigin } from "@/server/errors";
import { withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request => {
  const user = await requireUser(request);
  return Response.json(await listAgreementDeadlines(user,new URL(request.url).searchParams));
});

export const PATCH = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  const user = await requireUser(request);
  return Response.json(await acknowledgeAgreementDeadline(user,await readJson(request)));
});
