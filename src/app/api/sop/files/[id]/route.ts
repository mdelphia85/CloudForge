import { requireUser } from "@/server/auth";
import { operationalAttachmentResponse } from "@/server/engineering-file-security";
import { requireUuid } from "@/server/operations";
import { downloadSopFile } from "@/server/sop";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, context: Context) => {
  const row = await downloadSopFile(await requireUser(request), requireUuid((await context.params).id), new URL(request.url).searchParams);
  return operationalAttachmentResponse(row);
});
