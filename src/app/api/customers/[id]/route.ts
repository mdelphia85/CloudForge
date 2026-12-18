import { requireUser } from "@/server/auth";
import { changeCustomer, getCustomer } from "@/server/customers";
import { invitePortalAccount } from "@/server/customer-portal";
import { readJson, requireSameOrigin } from "@/server/errors";
import { operationsError, requireUuid } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, { params }: Context) =>
  Response.json(await getCustomer(await requireUser(request), requireUuid((await params).id, "Customer"), new URL(request.url).searchParams)));

export const PATCH = withOrganizationRoute(async (request, { params }: Context) => {
  requireSameOrigin(request);
  try {
    const user = await requireUser(request);
    const id = requireUuid((await params).id, "Customer");
    const input = await readJson(request);
    if (input.action === "portal_invite") {
      const invite = await invitePortalAccount(request, user, id, input.email);
      const origin = process.env.APP_ORIGIN ?? new URL(request.url).origin;
      return Response.json({ inviteLink: origin + "/join#token=" + encodeURIComponent(invite.token), expiresAt: invite.expiresAt },{ status:201 });
    }
    return Response.json(await changeCustomer(request, user, id, input));
  } catch (error) {
    throw operationsError(error);
  }
});
