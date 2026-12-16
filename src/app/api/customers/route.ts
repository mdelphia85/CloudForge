import { requireUser } from "@/server/auth";
import { createCustomer, listCustomers } from "@/server/customers";
import { readJson, requireSameOrigin } from "@/server/errors";
import { operationsError } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

export const GET = withOrganizationRoute(async request =>
  Response.json(await listCustomers(await requireUser(request), new URL(request.url).searchParams)));

export const POST = withOrganizationRoute(async request => {
  requireSameOrigin(request);
  try {
    return Response.json(await createCustomer(request, await requireUser(request), await readJson(request)), { status: 201 });
  } catch (error) {
    throw operationsError(error);
  }
});
