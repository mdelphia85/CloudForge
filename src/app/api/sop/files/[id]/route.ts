import { requireUser } from "@/server/auth";
import { operationalAttachmentResponse } from "@/server/engineering-file-security";
import { requireUuid } from "@/server/operations";
import { downloadSopFile } from "@/server/sop";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, context: Context) => {
  const row = await downloadSopFile(request, await requireUser(request), requireUuid((await context.params).id));
  return operationalAttachmentResponse(row);
});
