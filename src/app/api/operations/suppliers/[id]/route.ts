import { requireRole, requireUser } from "@/server/auth";
import { readJson, requireSameOrigin } from "@/server/errors";
import { operationsError, requireUuid } from "@/server/operations";
import { updateSupplier } from "@/server/phase3/purchasing";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const PUT = withOrganizationRoute(async (request, context: Context) => {
  requireSameOrigin(request);
  const user = await requireUser(request);
  requireRole(user, "admin", "operator");
  const id = requireUuid((await context.params).id, "Supplier");
  try {
    return Response.json(await updateSupplier(id, await readJson(request), user));
  } catch (error) {
    throw operationsError(error);
  }
});
