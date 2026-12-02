import { withOrganizationRoute } from "@/server/tenant-context";
import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { errorResponse } from "@/server/errors";
import { listOverview } from "@/server/operations";
import { inTransaction } from "@/server/db";
import { requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { OPERATIONS_MODULES_HEADER } from "@/lib/operations-overview";

async function handleGET(request:Request) {
  try {
    const user=await requireUser(request);
    const commercial=process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED==="true" ||
      process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED==="true";
    const allowed=commercial
      ? new Set((await inTransaction(client=>requireValidatedOrganizationLicense(client,user.organizationId))).claims.modules)
      : undefined;
    const headers = new Headers({ "Cache-Control": "no-store" });
    if (allowed) headers.set(OPERATIONS_MODULES_HEADER, [...allowed].join(","));
    return NextResponse.json(await listOverview(user, allowed), { headers });
  } catch(error) { return errorResponse(error); }
}

export const GET = withOrganizationRoute(handleGET);
