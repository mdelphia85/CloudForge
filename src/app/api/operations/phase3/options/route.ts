import { verifiedRouteModules, withOrganizationRoute } from "@/server/tenant-context";
import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { getPool } from "@/server/db";
import { errorResponse } from "@/server/errors";

async function handleGET(request: Request) {
  try {
    const user=await requireUser(request);
    const allowed = verifiedRouteModules(request);
    const { rows: [options] } = await getPool().query(
      `SELECT COALESCE((SELECT json_agg(eligible ORDER BY eligible."displayName") FROM (
          SELECT u.id,u.display_name AS "displayName",m.role
            FROM users u JOIN organization_memberships m ON m.user_id=u.id
           WHERE u.is_active AND u.account_kind='staff' AND m.organization_id=$1
        ) eligible),'[]'::json) AS users,
        CASE WHEN $2 THEN COALESCE((SELECT json_agg(eligible ORDER BY eligible.sku) FROM (
          SELECT id,sku,name,unit FROM inventory_items WHERE is_active AND organization_id=$1
        ) eligible),'[]'::json) ELSE '[]'::json END AS items`,
      [user.organizationId,!allowed || allowed.has("inventory")],
    );
    return NextResponse.json(options, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

export const GET = withOrganizationRoute(handleGET);
