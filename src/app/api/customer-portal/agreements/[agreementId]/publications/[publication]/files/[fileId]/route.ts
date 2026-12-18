import { requireUser } from "@/server/auth";
import { agreementRevisionNumber } from "@/server/customer-agreement-attachments";
import { getPublishedAgreementDocument } from "@/server/customer-portal";
import { operationalAttachmentResponse } from "@/server/engineering-file-security";
import { requireUuid } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ agreementId: string; publication: string; fileId: string }> };

export const GET = withOrganizationRoute(async (request, context: Context) => {
  const user = await requireUser(request,"customer");
  const { agreementId, publication, fileId } = await context.params;
  const file = await getPublishedAgreementDocument(user,{
    agreementId:requireUuid(agreementId,"Agreement"),
    publication:agreementRevisionNumber(publication),
    fileId:requireUuid(fileId,"Document"),
  },request);
  return operationalAttachmentResponse(file);
},"customer");
