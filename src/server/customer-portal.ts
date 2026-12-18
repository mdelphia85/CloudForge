import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { getAuthenticatedUser, requireRole, type AuthenticatedUser } from "@/server/auth";
import { listPublishedCustomerAgreements } from "@/server/customer-agreements";
import { inTransaction } from "@/server/db";
import { diagnosticsUsesTrustedTransport } from "@/server/diagnostics";
import { scanEngineeringFile, validateEngineeringFileIntegrity } from "@/server/engineering-file-security";
import { HttpError } from "@/server/errors";
import { lockOrganizationSeatAllocation, requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { issueOrganizationInvitation } from "@/server/organization-invitations";
import { audit, idempotencyKey, optionalText, requireUuid, shortText } from "@/server/phase4/shared";
import { licenseEnforced, revalidateStaffOperation } from "@/server/tenant-context";

function requirePortalAuthenticator(user: AuthenticatedUser) {
  if (!user.customerPortal || user.role !== "viewer") throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  if (!user.mfaEnabled || user.mfaRecoveryAuthenticated) {
    throw new HttpError(403,"PORTAL_AUTHENTICATOR_REQUIRED","Verify an active authenticator to access customer records.");
  }
}

async function requirePortalGrant(client: PoolClient, user: AuthenticatedUser, request: Request) {
  requirePortalAuthenticator(user);
  const { rows: known } = await client.query<{ customer_id: string }>(
    "SELECT customer_id FROM customer_portal_accounts WHERE organization_id=$1 AND user_id=$2 AND revoked_at IS NULL",
    [user.organizationId,user.id],
  );
  if (!known[0]) throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  // Customer administration locks the customer before changing grants or
  // revoking sessions. Follow the same lock order before rechecking both.
  const { rows: customers } = await client.query<{ id: string; company_name: string; code: string }>(
    "SELECT id,company_name,code FROM customers WHERE organization_id=$1 AND id=$2 AND status='active' FOR SHARE",
    [user.organizationId,known[0].customer_id],
  );
  if (!customers[0]) throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  const actor = await getAuthenticatedUser(request, "customer", client);
  if (!actor || actor.id !== user.id || actor.organizationId !== user.organizationId) {
    throw new HttpError(401, "UNAUTHENTICATED", "Sign in to continue.");
  }
  requirePortalAuthenticator(actor);
  const grant = await client.query(
    `SELECT user_id FROM customer_portal_accounts
       WHERE organization_id=$1 AND user_id=$2 AND customer_id=$3 AND revoked_at IS NULL
       FOR SHARE`, [actor.organizationId, actor.id, customers[0].id],
  );
  if (!grant.rowCount) throw new HttpError(403,"PORTAL_FORBIDDEN","Customer access is unavailable.");
  return customers[0];
}

async function permittedModules(client: PoolClient, organizationId: string) {
  if (!licenseEnforced()) return ["crm","equipment","field_service","telemetry"];
  const { claims } = await requireValidatedOrganizationLicense(client, organizationId);
  if (!claims.modules.includes("crm")) {
    throw new HttpError(403, "MODULE_NOT_LICENSED", "Customer access requires the CRM entitlement.");
  }
  return claims.modules;
}

export async function getPortal(user: AuthenticatedUser, agreementsAfter: string | null, request: Request) {
  return inTransaction(async client => {
    const modules = await permittedModules(client,user.organizationId);
    const account = await requirePortalGrant(client, user, request);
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
    const diagnosticsEnabled = modules.includes("equipment") && modules.includes("telemetry") && diagnosticsUsesTrustedTransport(request);
    const diagnostics = diagnosticsEnabled ? (await client.query(
      `SELECT r.id,a.asset_tag,r.scope,r.created_at,r.expires_at,
        CASE WHEN r.status='approved' AND r.expires_at<=clock_timestamp() THEN 'expired' ELSE r.status END AS status
       FROM diagnostic_requests r JOIN engineering_assets a ON (a.organization_id,a.id)=(r.organization_id,r.asset_id)
       WHERE r.organization_id=$1 AND r.customer_id_at_request=$2 AND a.customer_id=$2
         AND r.asset_scope_revision=a.diagnostic_scope_revision
       ORDER BY r.created_at DESC,r.id LIMIT 100`, [...scope],
    )).rows : [];
    const publication = await listPublishedCustomerAgreements(client,scope,agreementsAfter);
    return { account,facilities,equipment,requests,serviceEnabled,diagnosticsEnabled,diagnostics,...publication };
  });
}

export async function getPortalQuotes(request: Request, user: AuthenticatedUser, after: string | null) {
  if (after !== null && !/^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(after)) {
    throw new HttpError(400,"INVALID_QUOTE_CURSOR","Choose a valid quote page.");
  }
  return inTransaction(async client => {
    await permittedModules(client, user.organizationId);
    const account = await requirePortalGrant(client, user, request);
    const limit = 20;
    const { rows } = await client.query<{ quote_number: string }>(
      `WITH page AS (
         SELECT q.id,q.organization_id,q.customer_id,q.quote_number,q.portal_revision,q.status
         FROM customer_quotes q
         WHERE q.organization_id=$1 AND q.customer_id=$2 AND q.portal_revision IS NOT NULL
           AND ($3::text IS NULL OR q.quote_number>$3)
         ORDER BY q.quote_number LIMIT $4
       )
       SELECT q.id,q.quote_number,q.portal_revision AS revision,r.title,r.currency,r.valid_until::text,r.portal_terms AS terms,
         CASE WHEN q.status='approved' AND r.valid_until<(clock_timestamp() AT TIME ZONE 'UTC')::date
           THEN 'expired' ELSE q.status END AS status,
         amounts.total,amounts.lines
       FROM page q
       JOIN customer_quote_revisions r ON (r.organization_id,r.customer_id,r.quote_id,r.revision)
         =(q.organization_id,q.customer_id,q.id,q.portal_revision)
       CROSS JOIN LATERAL (
         SELECT sum(l.line_total)::text AS total,
           jsonb_agg(jsonb_build_object('position',l.position,'description',l.description,'quantity',l.quantity::text,
             'unit_price',l.unit_price::text,'discount_percent',l.discount_percent::text,'line_total',l.line_total::text)
             ORDER BY l.position) AS lines
         FROM customer_quote_lines l
         WHERE (l.organization_id,l.customer_id,l.quote_id,l.revision)=(r.organization_id,r.customer_id,r.quote_id,r.revision)
       ) amounts
       ORDER BY q.quote_number`,[user.organizationId,account.id,after,limit+1],
    );
    const quotes = rows.slice(0,limit);
    return { quotes, nextQuote:rows.length > limit ? quotes[limit-1].quote_number : null };
  });
}

export async function decidePortalQuote(request: Request, user: AuthenticatedUser, body: Record<string, unknown>) {
  const quoteId = requireUuid(body.quoteId,"Quote");
  const revision = body.revision;
  const outcome = body.outcome;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1 || revision > 20 ||
      (outcome !== "accepted" && outcome !== "rejected")) {
    throw new HttpError(400,"INVALID_QUOTE_DECISION","Choose a valid quote revision and decision.");
  }
  return inTransaction(async client => {
    await permittedModules(client, user.organizationId);
    const account = await requirePortalGrant(client, user, request);
    const scope = [user.organizationId,account.id,quoteId,revision];
    const quote = await client.query(
      `SELECT id FROM customer_quotes WHERE organization_id=$1 AND customer_id=$2 AND id=$3
         AND portal_revision=$4 FOR UPDATE`,scope,
    );
    if (!quote.rowCount) throw new HttpError(404,"QUOTE_NOT_FOUND","Published quote revision not found.");
    const { rows: [decision] } = await client.query<{ id: string; actor_id: string; outcome: string }>(
      `SELECT id,actor_id,outcome FROM customer_quote_portal_decisions
       WHERE organization_id=$1 AND customer_id=$2 AND quote_id=$3 AND revision=$4`,scope,
    );
    if (decision?.actor_id === user.id && decision.outcome === outcome) return { id:decision.id,outcome };
    const updated = await client.query(
      `UPDATE customer_quotes q SET status=$5
       FROM customer_quote_revisions r
       WHERE (q.organization_id,q.customer_id,q.id,q.portal_revision)=($1,$2,$3,$4)
         AND (r.organization_id,r.customer_id,r.quote_id,r.revision)=($1,$2,$3,$4)
         AND q.status='approved' AND r.valid_until>=(clock_timestamp() AT TIME ZONE 'UTC')::date`,[...scope,outcome],
    );
    if (!updated.rowCount) throw new HttpError(409,"QUOTE_UNAVAILABLE","This quote is expired or already has a decision.");
    const { rows: [receipt] } = await client.query<{ id: string }>(
      `INSERT INTO customer_quote_portal_decisions(organization_id,customer_id,quote_id,revision,actor_id,outcome)
       VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[...scope,user.id,outcome],
    );
    await client.query(
      `UPDATE customer_quotes SET decision_reference=$4 WHERE organization_id=$1 AND customer_id=$2 AND id=$3`,
      [...scope.slice(0,3),`Customer portal decision ${receipt.id}`],
    );
    await audit(client,user,`customer.quote.${outcome}`,"customer",account.id,{ quoteId,revision,receiptId:receipt.id,source:"customer_portal" });
    return { id:receipt.id,outcome };
  });
}

type PublishedDocument = { agreementId: string; publication: number; fileId: string };
const publishedDocumentScope = `
  FROM customer_agreements a JOIN customer_agreement_portal_files pf
    ON (pf.organization_id,pf.customer_id,pf.agreement_id,pf.publication)
      =(a.organization_id,a.customer_id,a.id,a.portal_publication)
  JOIN customer_agreement_attachments f ON (f.organization_id,f.customer_id,f.agreement_id,f.revision,f.id)
    =(pf.organization_id,pf.customer_id,pf.agreement_id,pf.revision,pf.attachment_id)
  WHERE (a.organization_id,a.customer_id,a.id,a.portal_publication,f.id)=($1,$2,$3,$4,$5)
    AND a.archived_at IS NULL`;

async function portalDocumentParameters(client: PoolClient, user: AuthenticatedUser, document: PublishedDocument, request: Request) {
  await permittedModules(client, user.organizationId);
  const account = await requirePortalGrant(client, user, request);
  return [user.organizationId, account.id, document.agreementId, document.publication, document.fileId];
}

export async function getPublishedAgreementDocument(user: AuthenticatedUser, document: PublishedDocument, request: Request) {
  const stored = await inTransaction(async client => {
    const params = await portalDocumentParameters(client, user, document, request);
    const { rows: [file] } = await client.query<{ file_name: string; file_data: Buffer; sha256: string; bytes: number }>(
      `SELECT f.file_name,f.file_data,f.sha256,octet_length(f.file_data) AS bytes ${publishedDocumentScope} FOR SHARE OF a`, params,
    );
    if (!file) throw new HttpError(404,"AGREEMENT_DOCUMENT_NOT_FOUND","Published document not found.");
    return file;
  });
  validateEngineeringFileIntegrity(stored.file_data,stored.sha256,stored.bytes);
  await scanEngineeringFile(stored.file_data);
  await inTransaction(async client => {
    const params = await portalDocumentParameters(client, user, document, request);
    const stillPublished = await client.query(
      `SELECT f.id ${publishedDocumentScope} AND (f.sha256,f.file_name,octet_length(f.file_data))=($6,$7,$8) FOR SHARE OF a,f`,
      [...params,stored.sha256,stored.file_name,stored.bytes],
    );
    if (!stillPublished.rowCount) throw new HttpError(404,"AGREEMENT_DOCUMENT_NOT_FOUND","Published document not found.");
    await audit(client,user,"customer_portal.agreement_document_downloaded","customer",String(params[1]),{
      ...document, sha256:stored.sha256,
    });
  });
  return stored;
}

export async function submitPortalRequest(request: Request, user: AuthenticatedUser, body: Record<string, unknown>) {
  const assetId = requireUuid(body.assetId,"Equipment");
  const title = shortText(body.title,"Request title",200);
  const description = optionalText(body.description,"Description",2000);
  const key = idempotencyKey(body.idempotencyKey);
  const digest = createHash("sha256").update(JSON.stringify([assetId,title,description])).digest("hex");
  return inTransaction(async client => {
    const modules = await permittedModules(client,user.organizationId);
    const account = await requirePortalGrant(client, user, request);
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

export async function invitePortalAccount(request: Request, initialUser: AuthenticatedUser, customerId: string, email: unknown) {
  requireRole(initialUser, "admin");
  return inTransaction(async client => {
    // Take the allocation lock before authorization takes a shared organization lock.
    await lockOrganizationSeatAllocation(client, initialUser.organizationId);
    const user = await revalidateStaffOperation(client, request, initialUser, "crm");
    requireRole(user, "admin");
    return issueOrganizationInvitation(client, user.organizationId, email, "viewer", user.id, customerId);
  });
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
