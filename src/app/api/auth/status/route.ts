import { NextResponse } from "next/server";
import { bootstrapTokenConfigured, getAuthenticatedUser } from "@/server/auth";
import { getPool, inTransaction } from "@/server/db";
import { errorResponse, HttpError } from "@/server/errors";
import { requireLicensedModule } from "@/server/license-entitlements";
import { observeOfflineLicenseClock } from "@/server/offline-license-clock";

async function canOpenCustomers(user: Awaited<ReturnType<typeof getAuthenticatedUser>>) {
  if (!user || user.customerPortal || user.role === "viewer" ||
      (process.env.CLOUDFORGE_MFA_REQUIRED === "true" && !user.mfaEnabled)) return false;
  if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED !== "true" &&
      process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED !== "true") return true;
  try {
    await observeOfflineLicenseClock();
    await inTransaction(client => requireLicensedModule(client, user.organizationId, "crm"));
    return true;
  } catch (error) {
    if (error instanceof HttpError) return false;
    throw error;
  }
}

export async function GET(request: Request) {
  try {
    const [users, user] = await Promise.all([
      getPool().query<{ count: string }>("SELECT count(*)::text AS count FROM users"),
      getAuthenticatedUser(request,"self"),
    ]);
    return NextResponse.json({
      setupRequired: users.rows[0].count === "0",
      setupEnabled: bootstrapTokenConfigured(),
      user,
      ...(await canOpenCustomers(user) ? { canOpenCustomers: true } : {}),
      ...(process.env.CLOUDFORGE_PASSWORD_RECOVERY_ENABLED === "true" ? { passwordRecoveryEnabled: true } : {}),
      ...(process.env.CLOUDFORGE_MFA_REQUIRED==="true" ? {mfaRequired:true} : {}),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
