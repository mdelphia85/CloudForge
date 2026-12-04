import { requireUser } from "@/server/auth";
import { requireSameOrigin } from "@/server/errors";
import { requireUuid } from "@/server/operations";
import { uploadMaintenanceAttachment } from "@/server/phase4/maintenance";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const POST = withOrganizationRoute(async (request, { params }: Context) => {
  requireSameOrigin(request);
  const user = await requireUser(request);
  const { id } = await params;
  const result = await uploadMaintenanceAttachment(requireUuid(id, "Work order"), request, user);
  return Response.json(result, { status: result.replayed ? 200 : 201 });
});
