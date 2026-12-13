import { requireUser } from "@/server/auth";
import { agreementRevisionNumber, downloadAgreementAttachment } from "@/server/customer-agreement-attachments";
import { operationalAttachmentResponse } from "@/server/engineering-file-security";
import { requireUuid } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string; agreementId: string; revision: string; fileId: string }> };

export const GET = withOrganizationRoute(async (request, context: Context) => {
  const user = await requireUser(request);
  const { id, agreementId, revision, fileId } = await context.params;
  const file = await downloadAgreementAttachment(request, user, {
    customerId: requireUuid(id, "Customer"), agreementId: requireUuid(agreementId, "Agreement"),
    revision: agreementRevisionNumber(revision),
  }, requireUuid(fileId, "Attachment"));
  return operationalAttachmentResponse(file);
});
