import { requireUser } from "@/server/auth";
import { agreementRevisionNumber, uploadAgreementAttachment } from "@/server/customer-agreement-attachments";
import { requireSameOrigin } from "@/server/errors";
import { operationsError, requireUuid } from "@/server/operations";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string; agreementId: string; revision: string }> };

export const POST = withOrganizationRoute(async (request, context: Context) => {
  requireSameOrigin(request);
  const user = await requireUser(request);
  const { id, agreementId, revision } = await context.params;
  try {
    const result = await uploadAgreementAttachment(user, {
      customerId: requireUuid(id, "Customer"), agreementId: requireUuid(agreementId, "Agreement"),
      revision: agreementRevisionNumber(revision),
    }, request);
    return Response.json(result, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    throw operationsError(error);
  }
});
