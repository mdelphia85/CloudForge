import { requireUser } from "@/server/auth";
import { readJson, requireSameOrigin } from "@/server/errors";
import { requireUuid, operationsError } from "@/server/operations";
import { changeSop, getSop } from "@/server/sop";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request, context: Context) => {
  const id = requireUuid((await context.params).id, "Revision");
  const search = new URL(request.url).searchParams;
  const result = await getSop(await requireUser(request), id, search);
  if (search.get("export") !== "true") return Response.json(result);
  const { revision, files } = result;
  return Response.json({ revision, files }, {
    headers: { "Content-Disposition": `attachment; filename="procedure-${id}.json"`, "X-Content-Type-Options": "nosniff" },
  });
});

export const PATCH = withOrganizationRoute(async (request, context: Context) => {
  requireSameOrigin(request);
  try {
    return Response.json(await changeSop(
      await requireUser(request), requireUuid((await context.params).id), await readJson(request), new URL(request.url).searchParams,
    ));
  } catch (error) {
    throw operationsError(error);
  }
});
