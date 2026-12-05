import { verifiedOverviewModules, withOrganizationRoute } from "@/server/tenant-context";
import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { errorResponse } from "@/server/errors";
import { listOverview } from "@/server/operations";
import { OPERATIONS_MODULES_HEADER } from "@/lib/operations-overview";

async function handleGET(request:Request) {
  try {
    const user=await requireUser(request);
    const allowed = verifiedOverviewModules(request);
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (allowed) headers.set(OPERATIONS_MODULES_HEADER, [...allowed].join(","));
    return NextResponse.json(await listOverview(user, allowed), { headers });
  } catch(error) { return errorResponse(error); }
}

export const GET = withOrganizationRoute(handleGET);
