import { requireUser } from "@/server/auth";
import { changeCustomer, getCustomer } from "@/server/customers";
import { readJson, requireSameOrigin } from "@/server/errors";
import { operationsError, requireUuid } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, { params }: Context) =>
  Response.json(await getCustomer(await requireUser(request), requireUuid((await params).id, "Customer"), new URL(request.url).searchParams)));

export const PATCH = withOrganizationRoute(async (request, { params }: Context) => {
  requireSameOrigin(request);
  try {
    return Response.json(await changeCustomer(await requireUser(request), requireUuid((await params).id, "Customer"), await readJson(request)));
  } catch (error) {
    throw operationsError(error);
  }
});
