import { requireUser } from "@/server/auth";
import { requireUuid } from "@/server/operations";
import { downloadSopFile } from "@/server/sop";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, context: Context) => {
  const row = await downloadSopFile(await requireUser(request), requireUuid((await context.params).id));
  return new Response(new Uint8Array(row.file_data), {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(row.file_name).replace(/'/g,"%27"),
      "Content-Length": String(row.bytes),
      "X-Content-Type-Options": "nosniff",
      "X-File-SHA256": row.sha256,
    },
  });
});
