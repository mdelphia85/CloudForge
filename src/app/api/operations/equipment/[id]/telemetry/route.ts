import { withOrganizationRoute } from "@/server/tenant-context";
import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth";
import { errorResponse, readJson, requireSameOrigin } from "@/server/errors";
import { configureTelemetryTag, getTelemetryStatus } from "@/server/phase4/telemetry";
import { requireUuid } from "@/server/phase4/shared";

type Context = { params: Promise<{ id: string }> };

async function handleGET(request: Request, { params }: Context) {
  try {
    const user = await requireUser(request);
    const { id } = await params;
    return NextResponse.json(await getTelemetryStatus(requireUuid(id, "equipmentId"), user, new URL(request.url).searchParams.get("provider")), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export const GET = withOrganizationRoute(handleGET);

async function handlePOST(request: Request, { params }: Context) {
  try {
    requireSameOrigin(request);
    const user = await requireUser(request);
    const { id } = await params;
    return NextResponse.json(await configureTelemetryTag(requireUuid(id, "equipmentId"), user, await readJson(request)), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export const POST = withOrganizationRoute(handlePOST);
