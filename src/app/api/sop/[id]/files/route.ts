import { requireUser } from "@/server/auth";
import { requireSameOrigin } from "@/server/errors";
import { requireUuid } from "@/server/operations";
import { uploadSopFile } from "@/server/sop";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const POST = withOrganizationRoute(async (request, context: Context) => {
  requireSameOrigin(request);
  return Response.json(await uploadSopFile(await requireUser(request), requireUuid((await context.params).id), request), { status: 201 });
});
