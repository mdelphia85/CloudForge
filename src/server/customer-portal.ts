import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { listPublishedCustomerAgreements } from "@/server/customer-agreements";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { issueOrganizationInvitation } from "@/server/organization-invitations";
import { audit, idempotencyKey, optionalText, requireUuid, shortText } from "@/server/phase4/shared";

async function requirePortalGrant(client: PoolClient, user: AuthenticatedUser) {
  if (!user.customerPortal || user.role !== "viewer") throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  if (!user.mfaEnabled || user.mfaRecoveryAuthenticated) {
    throw new HttpError(403,"PORTAL_AUTHENTICATOR_REQUIRED","Verify an active authenticator to access customer records.");
  }
  const { rows: known } = await client.query<{ customer_id: string }>(
    "SELECT customer_id FROM customer_portal_accounts WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL",
    [user.organizationId,user.id],
  );
  if (!known[0]) throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  // Administration locks the customer before it changes a grant. Take the
  // same lock order and confirm the current grant again after obtaining it.
  const { rows: customers } = await client.query<{ id: string; company_name: string; code: string }>(
    "SELECT id,company_name,code FROM customers WHERE organization_id=$1 AND id=$2 AND status='active' FOR SHARE",
    [user.organizationId,known[0].customer_id],
  );
  if (!customers[0]) throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  const grant = await client.query(
    `SELECT a.user_id FROM customer_portal_accounts a
       JOIN organization_memberships m ON m.organization_id=a.organization_id AND m.user_id=a.user_id
       JOIN users u ON u.id=a.user_id
       WHERE a.organization_id=$1 AND a.user_id=$2 AND a.customer_id=$3 AND a.revoked_at IS NULL
       AND m.role='viewer' AND u.is_active
       FOR SHARE OF a,m,u`,[user.organizationId,user.id,customers[0].id],
  );
  if (!grant.rowCount) throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  return customers[0];
}

async function permittedModules(client: PoolClient, organizationId: string) {
  if (process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true") {
    return (await requireValidatedOrganizationLicense(client,organizationId)).claims.modules;
  }
  return ["equipment","field_service"];
}

export async function getPortal(user: AuthenticatedUser, agreementsAfter: string | null) {
  return inTransaction(async client => {
    const modules = await permittedModules(client,user.organizationId);
    const account = await requirePortalGrant(client,user);
    const scope = [user.organizationId,account.id] as const;
    const facilities = (await client.query("SELECT id,code,name,city,region FROM customer_facilities WHERE organization_id=$1 AND customer_id=$2 AND archived_at IS NULL ORDER BY code LIMIT 200",[...scope])).rows;
    const equipment = modules.includes("equipment") ? (await client.query(
      `SELECT a.id,a.asset_tag,a.name,a.status,a.customer_facility_id
         FROM engineering_assets a WHERE a.organization_id=$1 AND a.customer_id=$2 ORDER BY a.asset_tag LIMIT 200`,[...scope],
    )).rows : [];
    const serviceEnabled = modules.includes("field_service") && modules.includes("equipment");
    const requests = serviceEnabled ? (await client.query(
      `SELECT j.id,j.title,j.status,j.created_at,a.asset_tag
         FROM field_service_jobs j JOIN engineering_assets a ON a.organization_id=j.organization_id AND a.id=j.asset_id
         WHERE j.organization_id=$1 AND j.portal_customer_id=$2 AND j.created_by=$3 AND a.customer_id=$2
         ORDER BY j.created_at DESC,j.id LIMIT 100`,[...scope,user.id],
    )).rows : [];
    const publication = await listPublishedCustomerAgreements(client,scope,agreementsAfter);
    return { account,facilities,equipment,requests,serviceEnabled,...publication };
  });
}

export async function submitPortalRequest(user: AuthenticatedUser, body: Record<string, unknown>) {
  const assetId = requireUuid(body.assetId,"Equipment");
  const title = shortText(body.title,"Request title",200);
  const description = optionalText(body.description,"Description",2000);
  const key = idempotencyKey(body.idempotencyKey);
  const digest = createHash("sha256").update(JSON.stringify([assetId,title,description])).digest("hex");
  return inTransaction(async client => {
    const modules = await permittedModules(client,user.organizationId);
    const account = await requirePortalGrant(client,user);
    if (!modules.includes("field_service") || !modules.includes("equipment")) {
      throw new HttpError(403,"MODULE_NOT_LICENSED","Service requests are unavailable for this customer account.");
    }
    const scope = [user.organizationId,account.id,user.id,key];
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[JSON.stringify(["portal-service",...scope])]);
    const equipment = await client.query<{ project_id: string | null; status: string }>(
      `SELECT project_id,status FROM engineering_assets WHERE organization_id=$1 AND customer_id=$2 AND id=$3 FOR SHARE`,
      [user.organizationId,account.id,assetId],
    );
    if (!equipment.rows[0]) throw new HttpError(404,"EQUIPMENT_NOT_FOUND","Equipment not found.");
    const previous = await client.query<{ id: string; portal_request_sha256: string }>(
      `SELECT id,portal_request_sha256 FROM field_service_jobs WHERE organization_id=$1 AND portal_customer_id=$2 AND created_by=$3 AND portal_request_key=$4`,scope,
    );
    if (previous.rows[0]) {
      const row = previous.rows[0];
      if (row.portal_request_sha256 !== digest) {
        throw new HttpError(409,"PORTAL_REQUEST_CONFLICT","This request key was already used.");
      }
      return { id: row.id };
    }
    if (equipment.rows[0].status === "retired") throw new HttpError(409,"EQUIPMENT_RETIRED","This equipment has been retired.");
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO field_service_jobs(organization_id,portal_customer_id,created_by,portal_request_key,asset_id,project_id,title,notes,portal_request_sha256)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [...scope,assetId,equipment.rows[0].project_id,title,description,digest],
    );
    await audit(client,user,"customer_portal.service_requested","field_service_job",rows[0].id,{ customerId:account.id,assetId });
    return rows[0];
  });
}

export async function invitePortalAccount(user: AuthenticatedUser, customerId: string, email: unknown) {
  requireRole(user,"admin");
  return inTransaction(client => issueOrganizationInvitation(client,user.organizationId,email,"viewer",user.id,customerId));
}

export async function listPortalAccounts(client: PoolClient, user: AuthenticatedUser, customerId: string) {
  if (user.role !== "admin") return [];
  return (await client.query(
    `SELECT a.user_id,u.email,u.display_name,a.granted_at,a.revoked_at
       FROM customer_portal_accounts a JOIN users u ON u.id=a.user_id
       WHERE a.organization_id=$1 AND a.customer_id=$2 ORDER BY a.granted_at DESC LIMIT 100`,[user.organizationId,customerId],
  )).rows;
}

export async function endCustomerPortalSessions(client: PoolClient, organizationId: string, customerId: string) {
  await client.query(
    `DELETE FROM sessions s USING customer_portal_accounts a
       WHERE s.organization_id=a.organization_id AND s.user_id=a.user_id AND a.organization_id=$1 AND a.customer_id=$2`,
    [organizationId,customerId],
  );
}

export async function setPortalAccountAccess(client: PoolClient, user: AuthenticatedUser, customerId: string, body: Record<string,unknown>) {
  requireRole(user,"admin");
  const member = requireUuid(body.userId,"Portal member");
  if (typeof body.enabled !== "boolean") throw new HttpError(400,"INVALID_PORTAL_ACCESS","Specify whether portal access is enabled.");
  const enabled = body.enabled;
  const change = await client.query(
    `UPDATE customer_portal_accounts SET revoked_at=CASE WHEN $4::boolean THEN NULL ELSE now() END
       WHERE organization_id=$1 AND customer_id=$2 AND user_id=$3 AND (revoked_at IS NOT NULL)=$4 RETURNING user_id`,
    [user.organizationId,customerId,member,enabled],
  );
  if (!change.rowCount) throw new HttpError(409,"PORTAL_ACCESS_UNAVAILABLE","The portal account or access state has changed.");
  await client.query("DELETE FROM sessions WHERE user_id=$1 AND organization_id=$2",[member,user.organizationId]);
  await audit(client,user,enabled?"customer_portal.reenabled":"customer_portal.revoked","customer",customerId,{ userId:member });
  return { id: member };
}
