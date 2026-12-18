import { withOrganizationRoute } from "@/server/tenant-context";
import { NextResponse } from "next/server";
import { requireRole, requireUser } from "@/server/auth";
import { errorResponse, readJson, requireSameOrigin } from "@/server/errors";
import { operationsError } from "@/server/operations";
import { createPurchaseOrder, listPurchaseOrders } from "@/server/phase3/purchasing";

async function handleGET(request: Request) {
  try {
    const user = await requireUser(request);
    return NextResponse.json(await listPurchaseOrders(user, new URL(request.url).searchParams), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}

async function handlePOST(request: Request) {
  try {
    requireSameOrigin(request);
    const user = await requireUser(request);
    requireRole(user, "admin", "operator");
    const order = await createPurchaseOrder(await readJson(request), user);
    return NextResponse.json({ id: order.id }, { status: order.replayed ? 200 : 201 });
  } catch (error) {
    return errorResponse(operationsError(error));
  }
}

export const GET = withOrganizationRoute(handleGET);
export const POST = withOrganizationRoute(handlePOST, "staff", "inventory");
