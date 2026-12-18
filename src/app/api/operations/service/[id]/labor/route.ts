import { requireUser } from "@/server/auth";
import { readJson, requireSameOrigin } from "@/server/errors";
import { listServiceLabor, recordServiceLabor } from "@/server/phase3/service-labor";
import { serviceJobId } from "@/server/phase3/field-service";
import { withOrganizationRoute } from "@/server/tenant-context";

type Context = { params: Promise<{ id: string }> };

export const GET = withOrganizationRoute(async (request:Request,{params}:Context) => {
  const jobId=serviceJobId((await params).id);
  return Response.json(await listServiceLabor(jobId,await requireUser(request),new URL(request.url).searchParams.get("after")));
});

export const POST = withOrganizationRoute(async (request:Request,{params}:Context) => {
  requireSameOrigin(request);
  const jobId=serviceJobId((await params).id);
  const entry=await recordServiceLabor(jobId,await requireUser(request),await readJson(request));
  return Response.json(entry,{status:entry.replayed ? 200 : 201});
});
