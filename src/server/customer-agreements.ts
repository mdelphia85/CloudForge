import "server-only";
import type { PoolClient } from "pg";
import { requireRole, type AuthenticatedUser } from "@/server/auth";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { requireLicensedModule, requireValidatedOrganizationLicense } from "@/server/license-entitlements";
import { audit, optionalText, parseDate, requireOperationsRole, requireUuid, shortText } from "@/server/phase4/shared";

type Scope = readonly [organization: string, customer: string];
type Body = Record<string, unknown>;
type Agreement = {
  id: string; current_revision: number; approved_revision: number | null; portal_publication: number | null;
  archived_at: Date | null; version: number;
};

const kinds = ["contract", "service", "maintenance", "warranty"];
const commercial = () => process.env.CLOUDFORGE_MULTI_ORGANIZATION_ENABLED === "true" || process.env.CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED === "true";

function agreementCode(value: unknown) {
  const valueUpper = shortText(value, "Agreement code", 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{1,39}$/.test(valueUpper)) {
    throw new HttpError(400, "INVALID_AGREEMENT_CODE", "Use 2 to 40 letters, digits, dots, hyphens or underscores.");
  }
  return valueUpper;
}

function selection(value: unknown, label: string) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 50) throw new HttpError(400, "INVALID_COVERAGE", `Select up to 50 ${label} records.`);
  const ids = value.map(id => requireUuid(id, label).toLowerCase());
  if (new Set(ids).size !== ids.length) throw new HttpError(400, "INVALID_COVERAGE", `Remove duplicate ${label} records.`);
  return ids;
}

export async function requireAgreementCustomer(client: PoolClient, scope: Scope, write: boolean) {
  const result = await client.query<{ status: string }>(
    `SELECT status FROM customers WHERE organization_id=$1 AND id=$2 ${write ? "FOR SHARE" : ""}`, [...scope],
  );
  if (!result.rows[0]) throw new HttpError(404, "CUSTOMER_NOT_FOUND", "Customer not found.");
  if (write && result.rows[0].status === "archived") throw new HttpError(409, "CUSTOMER_ARCHIVED", "This customer is archived.");
  return result.rows[0].status;
}

async function addRevision(client: PoolClient, user: AuthenticatedUser, scope: Scope, id: string, revision: number, body: Body) {
  const title = shortText(body.title, "Agreement title", 160);
  const coverage = shortText(body.coverage, "Coverage terms", 4000);
  const response = optionalText(body.response_commitment, "Response commitment", 1000);
  const effective = parseDate(body.effective_on, "Effective date");
  const expiry = parseDate(body.expires_on, "Expiry date");
  const renewal = parseDate(body.renew_on, "Renewal date");
  if (title.length < 2 || !effective || !expiry || expiry < effective || (renewal && (renewal < effective || renewal > expiry))) {
    throw new HttpError(400, "INVALID_AGREEMENT", "Enter a title and valid effective, expiry and renewal dates.");
  }
  const facilities = selection(body.facility_ids, "facility");
  const assets = selection(body.asset_ids, "equipment");
  if (assets.length && commercial()) await requireLicensedModule(client, user.organizationId, "equipment");
  const allowedFacilities = await client.query(
    `SELECT id FROM customer_facilities WHERE organization_id=$1 AND customer_id=$2 AND id=ANY($3::uuid[])
       AND archived_at IS NULL FOR SHARE`, [...scope,facilities],
  );
  const allowedAssets = await client.query(
    `SELECT id FROM engineering_assets WHERE organization_id=$1 AND customer_id=$2 AND id=ANY($3::uuid[])
       AND status<>'retired' FOR SHARE`, [...scope,assets],
  );
  if (allowedFacilities.rowCount !== facilities.length || allowedAssets.rowCount !== assets.length) {
    throw new HttpError(404, "COVERAGE_NOT_FOUND", "Select active facilities and equipment belonging to this customer.");
  }
  const key = [...scope,id,revision];
  await client.query(
    `INSERT INTO customer_agreement_revisions(organization_id,customer_id,agreement_id,revision,title,effective_on,expires_on,renew_on,coverage,response_commitment,created_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [...key,title,effective,expiry,renewal,coverage,response,user.id],
  );
  await client.query(
    `INSERT INTO customer_agreement_coverage(organization_id,customer_id,agreement_id,revision,facility_id,asset_id)
       SELECT $1::uuid,$2::uuid,$3::uuid,$4::int,facility_id,NULL::uuid FROM unnest($5::uuid[]) AS facility_id
       UNION ALL SELECT $1,$2,$3,$4,NULL::uuid,asset_id FROM unnest($6::uuid[]) AS asset_id`, [...key,facilities,assets],
  );
  await audit(client, user, "customer.agreement.revised", "customer", scope[1], { agreementId: id, revision });
}

export async function getCustomerAgreements(user: AuthenticatedUser, customerId: string, search: URLSearchParams) {
  requireOperationsRole(user);
  const scope: Scope = [user.organizationId,customerId];
  return inTransaction(async client => {
    await requireAgreementCustomer(client,scope,false);
    if (search.has("agreement")) {
      const id = requireUuid(search.get("agreement"), "Agreement");
      const requested = search.get("revision");
      const revision = requested === null ? null : Number(requested);
      if (revision !== null && (!Number.isSafeInteger(revision) || revision < 1 || revision > 2_147_483_647)) {
        throw new HttpError(400, "INVALID_REVISION", "Choose a valid agreement revision.");
      }
      const includeEquipment = !commercial() || (await requireValidatedOrganizationLicense(client,user.organizationId)).claims.modules.includes("equipment");
      const detail = await client.query(
        `SELECT r.title,r.revision,r.effective_on::text,r.expires_on::text,r.renew_on::text,r.coverage,r.response_commitment,r.created_by,
           r.created_at AS recorded_at,a.current_revision,a.approved_revision,a.version,
           (NOT $5 AND EXISTS(SELECT 1 FROM customer_agreement_coverage c
             WHERE (c.organization_id,c.customer_id,c.agreement_id,c.revision)=(r.organization_id,r.customer_id,r.agreement_id,r.revision)
             AND c.asset_id IS NOT NULL)) AS equipment_coverage_locked,
           (SELECT ARRAY(SELECT c.facility_id FROM customer_agreement_coverage c
              WHERE (c.organization_id,c.customer_id,c.agreement_id,c.revision)=(r.organization_id,r.customer_id,r.agreement_id,r.revision)
              AND c.facility_id IS NOT NULL ORDER BY c.facility_id)) AS facility_ids,
           (SELECT ARRAY(SELECT c.asset_id FROM customer_agreement_coverage c
              WHERE (c.organization_id,c.customer_id,c.agreement_id,c.revision)=(r.organization_id,r.customer_id,r.agreement_id,r.revision)
              AND c.asset_id IS NOT NULL AND $5 ORDER BY c.asset_id)) AS asset_ids,
           coalesce((SELECT jsonb_agg(jsonb_build_object(
                'id',f.id,'file_name',f.file_name,'bytes',octet_length(f.file_data),'uploaded_at',f.uploaded_at)
                ORDER BY f.file_name,f.id)
              FROM customer_agreement_attachments f
              WHERE (f.organization_id,f.customer_id,f.agreement_id,f.revision)
                =(r.organization_id,r.customer_id,r.agreement_id,r.revision)), '[]'::jsonb) AS files
           FROM customer_agreements a JOIN customer_agreement_revisions r
             ON (r.organization_id,r.customer_id,r.agreement_id)=(a.organization_id,a.customer_id,a.id)
           WHERE a.organization_id=$1 AND a.customer_id=$2 AND a.id=$3 AND r.revision=coalesce($4,a.current_revision)`,
        [...scope,id,revision,includeEquipment],
      );
      if (!detail.rows[0]) throw new HttpError(404,"AGREEMENT_NOT_FOUND","Agreement revision not found.");
      return { detail: detail.rows[0] };
    }
    const after = search.get("after");
    const rows = (await client.query<{ code: string }>(
      `SELECT a.id,a.code,a.kind,a.current_revision,a.approved_revision,a.archived_at,a.version,r.title,r.created_by,
         (r.created_by=$4 OR EXISTS (SELECT 1 FROM customer_agreement_attachments f
           WHERE (f.organization_id,f.customer_id,f.agreement_id,f.revision)
             =(r.organization_id,r.customer_id,r.agreement_id,r.revision) AND f.uploaded_by=$4)) AS contributed,
         publication.revision AS published_revision,
         p.effective_on::text,p.expires_on::text,p.renew_on::text,
         CASE WHEN a.archived_at IS NOT NULL THEN 'archived' WHEN p.revision IS NULL THEN 'draft'
           WHEN p.expires_on < (now() AT TIME ZONE 'UTC')::date THEN 'expired'
           WHEN p.effective_on > (now() AT TIME ZONE 'UTC')::date THEN 'scheduled' ELSE 'active' END AS status
       FROM customer_agreements a JOIN customer_agreement_revisions r
         ON (r.organization_id,r.customer_id,r.agreement_id,r.revision)=(a.organization_id,a.customer_id,a.id,a.current_revision)
       LEFT JOIN customer_agreement_revisions p
         ON (p.organization_id,p.customer_id,p.agreement_id,p.revision)=(a.organization_id,a.customer_id,a.id,a.approved_revision)
       LEFT JOIN customer_agreement_publications publication
         ON (publication.organization_id,publication.customer_id,publication.agreement_id,publication.publication)=
            (a.organization_id,a.customer_id,a.id,a.portal_publication)
       WHERE a.organization_id=$1 AND a.customer_id=$2 AND ($3::text IS NULL OR a.code>$3) ORDER BY a.code LIMIT 26`,
      [...scope,after === null ? null : agreementCode(after),user.id],
    )).rows;
    return { agreements: rows.slice(0,25), next: rows.length > 25 ? rows[24].code : null };
  });
}

export async function listPublishedCustomerAgreements(client: PoolClient, scope: Scope, after: string | null) {
  const { rows } = await client.query<{ code: string; documents: { name: string; path: string }[] | null }>(
    `SELECT a.code,a.kind,p.revision,p.summary,r.effective_on::text,r.expires_on::text,r.renew_on::text,
       CASE WHEN r.expires_on < (now() AT TIME ZONE 'UTC')::date THEN 'expired'
         WHEN r.effective_on > (now() AT TIME ZONE 'UTC')::date THEN 'scheduled' ELSE 'active' END AS status,
       (SELECT jsonb_agg(jsonb_build_object('name',f.file_name,'path',
          '/api/customer-portal/agreements/'||p.agreement_id||'/publications/'||p.publication||'/files/'||f.id)
          ORDER BY f.file_name,f.id)
        FROM customer_agreement_portal_files pf JOIN customer_agreement_attachments f
          ON (f.organization_id,f.customer_id,f.agreement_id,f.revision,f.id)
            =(pf.organization_id,pf.customer_id,pf.agreement_id,pf.revision,pf.attachment_id)
        WHERE (pf.organization_id,pf.customer_id,pf.agreement_id,pf.publication)
          =(p.organization_id,p.customer_id,p.agreement_id,p.publication)) AS documents
     FROM customer_agreements a JOIN customer_agreement_publications p
       ON (p.organization_id,p.customer_id,p.agreement_id,p.publication)=(a.organization_id,a.customer_id,a.id,a.portal_publication)
     JOIN customer_agreement_revisions r
       ON (r.organization_id,r.customer_id,r.agreement_id,r.revision)=(p.organization_id,p.customer_id,p.agreement_id,p.revision)
     WHERE a.organization_id=$1 AND a.customer_id=$2 AND a.archived_at IS NULL
       AND ($3::text IS NULL OR a.code>$3) ORDER BY a.code LIMIT 26`,
    [...scope,after === null ? null : agreementCode(after)],
  );
  const agreements = rows.slice(0,25).map(({ documents, ...agreement }) => documents ? { ...agreement, documents } : agreement);
  return { agreements, nextAgreement: rows.length > 25 ? rows[24].code : null };
}

export async function changeCustomerAgreement(user: AuthenticatedUser, customerId: string, body: Body) {
  requireOperationsRole(user);
  const scope: Scope = [user.organizationId,customerId];
  return inTransaction(async client => {
    const customerStatus = await requireAgreementCustomer(client,scope,true);
    if (body.action === "create") {
      const kind = kinds.find(value => value === body.kind);
      if (!kind) throw new HttpError(400,"INVALID_AGREEMENT_KIND","Choose a contract, service, maintenance or warranty record.");
      const { rows } = await client.query<{ id: string }>(
        "INSERT INTO customer_agreements(organization_id,customer_id,code,kind) VALUES($1,$2,$3,$4) RETURNING id",
        [...scope,agreementCode(body.code),kind],
      );
      await addRevision(client,user,scope,rows[0].id,1,body);
      return { id: rows[0].id, version: 1 };
    }
    const id = requireUuid(body.id,"Agreement");
    const params = [...scope,id];
    const { rows: [record] } = await client.query<Agreement>(
      "SELECT id,current_revision,approved_revision,portal_publication,archived_at,version FROM customer_agreements WHERE organization_id=$1 AND customer_id=$2 AND id=$3 FOR UPDATE", params,
    );
    if (!record) throw new HttpError(404,"AGREEMENT_NOT_FOUND","Agreement not found.");
    if (record.archived_at || record.version !== body.version) {
      throw new HttpError(409,"AGREEMENT_CONFLICT","This agreement is archived or has changed. Reload it before continuing.");
    }
    switch (body.action) {
      case "revise": {
        if (commercial() && (await client.query(
          `SELECT 1 FROM customer_agreement_coverage WHERE organization_id=$1 AND customer_id=$2 AND agreement_id=$3
             AND revision=$4 AND asset_id IS NOT NULL LIMIT 1`, [...params,record.current_revision],
        )).rowCount) await requireLicensedModule(client,user.organizationId,"equipment");
        await addRevision(client,user,scope,id,record.current_revision + 1,body);
        await client.query("UPDATE customer_agreements SET current_revision=current_revision+1,version=version+1 WHERE organization_id=$1 AND customer_id=$2 AND id=$3", params);
        break;
      }
      case "approve": {
        requireRole(user,"admin");
        if (record.current_revision === record.approved_revision) throw new HttpError(409,"AGREEMENT_APPROVED","This revision is already approved.");
        const { rows: [draft] } = await client.query<{ contributed: boolean; has_equipment: boolean }>(
          `SELECT (r.created_by=$5 OR EXISTS (SELECT 1 FROM customer_agreement_attachments f
                WHERE (f.organization_id,f.customer_id,f.agreement_id,f.revision)
                  =(r.organization_id,r.customer_id,r.agreement_id,r.revision) AND f.uploaded_by=$5)) AS contributed,
             EXISTS (SELECT 1 FROM customer_agreement_coverage c WHERE
             (c.organization_id,c.customer_id,c.agreement_id,c.revision)=(r.organization_id,r.customer_id,r.agreement_id,r.revision)
             AND c.asset_id IS NOT NULL) AS has_equipment FROM customer_agreement_revisions r
           WHERE r.organization_id=$1 AND r.customer_id=$2 AND r.agreement_id=$3 AND r.revision=$4`, [...params,record.current_revision,user.id],
        );
        if (draft.contributed) throw new HttpError(403,"INDEPENDENT_APPROVAL_REQUIRED","An administrator who did not draft this revision or attach its documents must approve it.");
        if (draft.has_equipment && commercial()) await requireLicensedModule(client,user.organizationId,"equipment");
        await client.query("UPDATE customer_agreements SET approved_revision=current_revision,version=version+1 WHERE organization_id=$1 AND customer_id=$2 AND id=$3", params);
        await audit(client,user,"customer.agreement.approved","customer",customerId,{ agreementId: id, revision: record.current_revision });
        break;
      }
      case "publish": {
        requireRole(user,"admin");
        if (customerStatus !== "active") throw new HttpError(409,"CUSTOMER_INACTIVE","Activate this customer before publishing an agreement.");
        if (!record.approved_revision || record.approved_revision !== body.revision) {
          throw new HttpError(409,"AGREEMENT_NOT_APPROVED","Select the approved revision to share with this customer.");
        }
        const summary = shortText(body.summary,"Customer-facing summary",2000);
        if (summary.length < 2) throw new HttpError(400,"INVALID_AGREEMENT_SUMMARY","Enter a customer-facing summary.");
        const attachmentIds = selection(body.attachment_ids,"document");
        const publication = record.version + 1;
        await client.query(
          `INSERT INTO customer_agreement_publications(organization_id,customer_id,agreement_id,publication,revision,summary,published_by)
             VALUES($1,$2,$3,$4,$5,$6,$7)`, [...params,publication,record.approved_revision,summary,user.id],
        );
        if (attachmentIds.length) {
          const files = await client.query(
            `INSERT INTO customer_agreement_portal_files(organization_id,customer_id,agreement_id,publication,revision,attachment_id)
               SELECT organization_id,customer_id,agreement_id,$4,revision,id FROM customer_agreement_attachments
                WHERE (organization_id,customer_id,agreement_id,revision)=($1,$2,$3,$5) AND id=ANY($6::uuid[])`,
            [...params,publication,record.approved_revision,attachmentIds],
          );
          if (files.rowCount !== attachmentIds.length) {
            throw new HttpError(404,"AGREEMENT_DOCUMENT_NOT_FOUND","Choose documents attached to the approved revision.");
          }
        }
        await client.query("UPDATE customer_agreements SET portal_publication=version+1,version=version+1 WHERE organization_id=$1 AND customer_id=$2 AND id=$3",params);
        await audit(client,user,"customer.agreement.published","customer",customerId,{
          agreementId:id, revision:record.approved_revision, attachmentIds,
        });
        break;
      }
      case "withdraw": {
        requireRole(user,"admin");
        if (record.portal_publication === null) throw new HttpError(409,"AGREEMENT_NOT_PUBLISHED","This agreement is not published.");
        await client.query("UPDATE customer_agreements SET portal_publication=NULL,version=version+1 WHERE organization_id=$1 AND customer_id=$2 AND id=$3",params);
        await audit(client,user,"customer.agreement.withdrawn","customer",customerId,{ agreementId:id,publication:record.portal_publication });
        break;
      }
      case "archive":
        requireRole(user,"admin");
        await client.query("UPDATE customer_agreements SET archived_at=now(),portal_publication=NULL,version=version+1 WHERE organization_id=$1 AND customer_id=$2 AND id=$3", params);
        await audit(client,user,"customer.agreement.archived","customer",customerId,{ agreementId: id, revision: record.current_revision });
        break;
      default:
        throw new HttpError(400,"INVALID_AGREEMENT_ACTION","Choose a valid agreement action.");
    }
    return { id, version: record.version + 1 };
  });
}
