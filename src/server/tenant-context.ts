import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { PoolClient } from "pg";
import { getAuthenticatedUser, requireUser, type AuthenticatedUser } from "@/server/auth";
import { errorResponse, HttpError } from "@/server/errors";
import { inTransaction } from "@/server/db";
import { requireLicensedModule, requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import type { LicenseModule } from "@/server/licensing";
import { observeOfflineLicenseClock } from "@/server/offline-license-clock";

export type OrganizationContext = {
  organizationId: string;
  userId: string;
};

type VerifiedRoute = {
  request: Request;
  access: "staff" | "customer";
  user: AuthenticatedUser;
  licensedModules?: readonly LicenseModule[];
};

type RouteContext = { organization: OrganizationContext; verified: VerifiedRoute };
declare global {
  var cloudForgeOrganizationContext: AsyncLocalStorage<RouteContext> | undefined;
}

// Next.js can bundle API routes separately in the same process. The shared
// connection pool and every route must consult the same request-local store.
const context = globalThis.cloudForgeOrganizationContext ??=
  new AsyncLocalStorage<RouteContext>();

export function activeOrganizationContext(): OrganizationContext | undefined {
  return context.getStore()?.organization;
}

export function verifiedRouteUser(request: Request, access: "staff" | "customer" | "self"): AuthenticatedUser | undefined {
  const verified = context.getStore()?.verified;
  // Reuse only this invocation's authenticated identity, and only for the
  // same account scope. Each new route authenticates before entering context.
  return verified?.request === request && verified.access === access ? { ...verified.user } : undefined;
}

/**
 * Each API request receives its own async context. Never use enterWith(),
 * module globals or connection-scoped SET for tenant identity: concurrent
 * customer requests may otherwise inherit one another's organization.
 *
 * Authentication reads the globally scoped session record; the organization
 * is derived from its verified active membership. Request bodies and headers
 * are never accepted as authorization evidence.
 */
function moduleForPath(path: string): LicenseModule | null {
  // The platform-owner control plane must remain accessible to install/renew
  // a license. Never expose customer operations through these routes.
  if (path.startsWith("/api/platform/") || path.startsWith("/api/users/") ||
      path === "/api/users" || (path.startsWith("/api/organizations/invitations") ||
       path.startsWith("/api/organizations/members"))) {
    return null;
  }
  if (path === "/api/customers" || path.startsWith("/api/customers/")) return "crm";
  if (path === "/api/customer-portal" || path === "/api/customer-portal/quotes" ||
      path.startsWith("/api/customer-portal/agreements/")) return "crm";
  if (path === "/api/sop" || path.startsWith("/api/sop/")) return "engineering";
  if (path === "/api/diagnostics" || path.startsWith("/api/diagnostics/")) return "telemetry";
  if (path.startsWith("/api/inventory")) return "inventory";
  if (path.startsWith("/api/engineering")) return "engineering";
  if (path.startsWith("/api/gateways")) return "telemetry";
  if (path.startsWith("/api/operations/engineering")) return "engineering";
  if (path.startsWith("/api/operations/equipment") ||
      path.startsWith("/api/operations/maintenance") ||
      path.startsWith("/api/operations/analytics")) return "equipment";
  if (path.startsWith("/api/operations/telemetry")) return "telemetry";
  if (path.startsWith("/api/operations/production")) return "production";
  if (path.startsWith("/api/operations/projects")) return "projects";
  if (path.startsWith("/api/operations/service")) return "field_service";
  if (path.startsWith("/api/operations/purchasing") ||
      path.startsWith("/api/operations/suppliers") ||
      path.startsWith("/api/operations/purchase-orders")) return "purchasing";
  if (path.startsWith("/api/operations/reservations") ||
      path.startsWith("/api/operations/material-shortages")) return "inventory";
  const resource = path.match(/^\/api\/operations\/([a-z_-]+)(?:\/|$)/)?.[1];
  const directResources: Record<string,LicenseModule> = {
    projects: "projects", tasks: "projects", assets: "equipment",
    bom: "engineering", documents: "engineering",
    production: "production", purchasing: "purchasing", service: "field_service",
  };
  return resource ? directResources[resource] ?? null : null;
}

export function licenseEnforced() {
  return process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" ||
    process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true";
}

function requireAdditionalModule(modules: readonly LicenseModule[], module?: LicenseModule) {
  if (module && !modules.includes(module)) {
    throw new HttpError(403,"MODULE_NOT_LICENSED",`The ${module} module is also required for this operation.`);
  }
}

export async function revalidateStaffOperation(
  client: PoolClient, request: Request, initialUser: AuthenticatedUser, licensedModule: LicenseModule,
  additionalModule?: LicenseModule,
) {
  if (licenseEnforced()) {
    const { claims } = await requireLicensedModule(client, initialUser.organizationId, licensedModule);
    requireAdditionalModule(claims.modules, additionalModule);
  }
  const actor = await getAuthenticatedUser(request, "staff", client);
  if (!actor || actor.id !== initialUser.id || actor.organizationId !== initialUser.organizationId ||
      (process.env.CLOUDFORGE_MFA_REQUIRED === "true" && !actor.mfaEnabled)) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in to continue.");
  }
  return actor;
}

export function verifiedRouteModules(request: Request): ReadonlySet<LicenseModule> | undefined {
  if (!licenseEnforced()) return undefined;
  const verified = context.getStore()?.verified;
  if (verified?.request !== request || !verified.licensedModules) {
    throw new HttpError(403,"UNCLASSIFIED_OPERATION","The operation requires verified module entitlements.");
  }
  return new Set(verified.licensedModules);
}

async function enforceRouteLicense(organizationId: string, requestUrl: string, additionalModule?: LicenseModule): Promise<readonly LicenseModule[] | undefined> {
  const path = new URL(requestUrl).pathname;
  // Aggregate handlers filter their payloads by the active signed license.
  // Validate the organization entitlement here before executing either query.
  if (path === "/api/operations/overview" ||
      path === "/api/operations/phase3/options" ||
      path === "/api/operations/analytics/questions") {
    const { claims } = await inTransaction(client => requireValidatedOrganizationLicense(client,organizationId));
    return claims.modules;
  }
  const licensedModule = moduleForPath(path);
  if (!licensedModule) {
    if (path.startsWith("/api/platform/") || path.startsWith("/api/users") ||
        (path.startsWith("/api/organizations/invitations") ||
       path.startsWith("/api/organizations/members"))) return;
    throw new HttpError(403, "UNCLASSIFIED_OPERATION",
      "The requested operation has not been approved for multi-organization licensing.");
  }
  const { claims } = await inTransaction(client => requireLicensedModule(client, organizationId, licensedModule));
  const equipmentTelemetry = /^\/api\/operations\/equipment\/[^/]+\/(?:telemetry|alarms)(?:\/|$)/.test(path);
  const linkedModule = additionalModule ?? (equipmentTelemetry ? "telemetry" : undefined);
  requireAdditionalModule(claims.modules, linkedModule);
  return claims.modules;
}

export function withOrganizationRoute<Args extends unknown[]>(
  handler: (request: Request, ...args: Args) => Promise<Response>,
  account: "staff" | "customer" = "staff",
  additionalModule?: LicenseModule,
): (request: Request, ...args: Args) => Promise<Response> {
  return async (request: Request, ...args: Args): Promise<Response> => {
    try {
      const user = await requireUser(request,account);
      if(process.env.CLOUDFORGE_MFA_REQUIRED==="true" && !user.mfaEnabled) {
        throw new HttpError(403,"MFA_SETUP_REQUIRED",
          "Set up an authenticator and recovery codes before accessing commercial operations.");
      }
      await observeOfflineLicenseClock();
      const licensedModules = licenseEnforced() ? await enforceRouteLicense(user.organizationId, request.url, additionalModule) : undefined;
      const response = await context.run(
        {
          organization: { organizationId: user.organizationId, userId: user.id },
          verified: { request, access: account, user, licensedModules },
        },
        () => handler(request, ...args),
      );
      const cacheControl = response.headers.get("Cache-Control") ?? "";
      if (!cacheControl.split(",").some(directive => directive.trim().toLowerCase() === "no-store")) {
        response.headers.set("Cache-Control", "private, no-store");
      }
      return response;
    } catch (error) {
      return errorResponse(error);
    }
  };
}
