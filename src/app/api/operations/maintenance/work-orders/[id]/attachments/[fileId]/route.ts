import { requireUser } from "@/server/auth";
import { operationalAttachmentResponse } from "@/server/engineering-file-security";
import { requireUuid } from "@/server/operations";
import { downloadMaintenanceAttachment } from "@/server/phase4/maintenance";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string; fileId: string }> };

export const GET = withOrganizationRoute(async (request, { params }: Context) => {
  const user = await requireUser(request);
  const { id, fileId } = await params;
  return operationalAttachmentResponse(await downloadMaintenanceAttachment(
    requireUuid(id, "Work order"), requireUuid(fileId, "Attachment"), user, request,
  ));
});
