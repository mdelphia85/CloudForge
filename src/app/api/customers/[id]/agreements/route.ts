import { requireUser } from "@/server/auth";
import { changeCustomerAgreement, getCustomerAgreements } from "@/server/customer-agreements";
import { readJson, requireSameOrigin } from "@/server/errors";
import { operationsError, requireUuid } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, { params }: Context) =>
  Response.json(await getCustomerAgreements(await requireUser(request), requireUuid((await params).id,"Customer"), new URL(request.url).searchParams)));

export const PATCH = withOrganizationRoute(async (request, { params }: Context) => {
  requireSameOrigin(request);
  try {
    const input = await readJson(request);
    const result = await changeCustomerAgreement(await requireUser(request), requireUuid((await params).id,"Customer"),input);
    return Response.json(result,{ status: input.action === "create" ? 201 : 200 });
  } catch (error) {
    throw operationsError(error);
  }
});
