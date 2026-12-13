import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import type { AuthenticatedUser } from "@/server/auth";
import { requireAgreementCustomer } from "@/server/customer-agreements";
import { inTransaction } from "@/server/db";
import { readOperationalAttachment, scanEngineeringFile, validateEngineeringFileIntegrity } from "@/server/engineering-file-security";
import { HttpError } from "@/server/errors";
import { audit, requireOperationsRole } from "@/server/phase4/shared";
import { revalidateStaffOperation } from "@/server/tenant-context";

type AgreementRevision = { customerId: string; agreementId: string; revision: number };

export function agreementRevisionNumber(value: string | null) {
  if (value === null || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2_147_483_647) {
    throw new HttpError(400, "INVALID_REVISION", "Choose a valid agreement revision.");
  }
  return Number(value);
}

async function loadDraft(client: PoolClient, scope: [string, string, string, number], lock: boolean) {
  await requireAgreementCustomer(client, [scope[0], scope[1]], lock);
  const { rows: [agreement] } = await client.query<{ version: number; editable: boolean }>(
    `SELECT version, archived_at IS NULL AND current_revision=$4 AND approved_revision IS DISTINCT FROM $4 AS editable
       FROM customer_agreements WHERE (organization_id,customer_id,id)=($1,$2,$3)${lock ? " FOR UPDATE" : ""}`, scope,
  );
  if (!agreement) throw new HttpError(404, "AGREEMENT_NOT_FOUND", "Agreement not found.");
  if (!agreement.editable) throw new HttpError(409, "AGREEMENT_FILE_REVISION_CLOSED", "Open the current unapproved revision to add an attachment.");
  return agreement;
}

export async function uploadAgreementAttachment(user: AuthenticatedUser, identity: AgreementRevision, request: Request) {
  requireOperationsRole(user);
  const { customerId, agreementId, revision } = identity;
  const scope: [string, string, string, number] = [user.organizationId, customerId, agreementId, revision];
  const version = agreementRevisionNumber(request.headers.get("x-agreement-version"));
  await inTransaction(client => loadDraft(client, scope, false));
  const { name, bytes } = await readOperationalAttachment(request, { limit: "AGREEMENT_FILE_TOO_LARGE", empty: "AGREEMENT_FILE_EMPTY" });
  await scanEngineeringFile(bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return inTransaction(async client => {
    const actor = await revalidateStaffOperation(client, request, user, "crm");
    requireOperationsRole(actor);
    const agreement = await loadDraft(client, scope, true);
    const { rows: [existing] } = await client.query<{ id: string; sha256: string }>(
      `SELECT id,sha256 FROM customer_agreement_attachments
       WHERE (organization_id,customer_id,agreement_id,revision,file_name)=($1,$2,$3,$4,$5)`, [...scope,name],
    );
    if (existing) {
      if (existing.sha256 !== sha256) throw new HttpError(409, "AGREEMENT_FILE_NAME_EXISTS", "Use a different file name for this revision.");
      return { id: existing.id, replayed: true, version: agreement.version };
    }
    if (agreement.version !== version) {
      throw new HttpError(409, "AGREEMENT_CONFLICT", "This agreement changed. Reload it before continuing.");
    }
    const { rows: [documentCount] } = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM customer_agreement_attachments
       WHERE (organization_id,customer_id,agreement_id,revision)=($1,$2,$3,$4)`, scope,
    );
    if (documentCount.count >= 50) {
      throw new HttpError(409, "AGREEMENT_FILE_LIMIT", "An agreement revision can contain up to 50 attachments.");
    }
    const { rows: [file] } = await client.query<{ id: string }>(
      `INSERT INTO customer_agreement_attachments(organization_id,customer_id,agreement_id,revision,file_name,file_data,sha256,uploaded_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [...scope,name,bytes,sha256,user.id],
    );
    await client.query(
      "UPDATE customer_agreements SET version=version+1 WHERE organization_id=$1 AND customer_id=$2 AND id=$3",
      scope.slice(0,3),
    );
    await audit(client,actor,"customer.agreement.attachment_added","customer",customerId,{ agreementId, revision, fileId:file.id, sha256 });
    return { id: file.id, replayed: false, version: agreement.version + 1 };
  });
}

export async function downloadAgreementAttachment(request: Request, user: AuthenticatedUser, identity: AgreementRevision, id: string) {
  requireOperationsRole(user);
  const { customerId, agreementId, revision } = identity;
  const scope = [user.organizationId,customerId,agreementId,revision,id];
  const file = await inTransaction(async client => {
    const { rows: [stored] } = await client.query<{ file_name: string; file_data: Buffer; sha256: string; bytes: number }>(
      `SELECT file_name,file_data,sha256,octet_length(file_data) AS bytes FROM customer_agreement_attachments
       WHERE (organization_id,customer_id,agreement_id,revision,id)=($1,$2,$3,$4,$5)`, scope,
    );
    if (!stored) throw new HttpError(404,"AGREEMENT_FILE_NOT_FOUND","Agreement attachment not found.");
    return stored;
  });
  validateEngineeringFileIntegrity(file.file_data,file.sha256,file.bytes);
  await scanEngineeringFile(file.file_data);
  await inTransaction(async client => {
    const actor = await revalidateStaffOperation(client, request, user, "crm");
    requireOperationsRole(actor);
    const allowed = await client.query(
      `SELECT id FROM customer_agreement_attachments
       WHERE (organization_id,customer_id,agreement_id,revision,id)=($1,$2,$3,$4,$5)
         AND (file_name,sha256,octet_length(file_data))=($6,$7,$8) FOR SHARE`,
      [...scope,file.file_name,file.sha256,file.bytes],
    );
    if (!allowed.rowCount) throw new HttpError(404,"AGREEMENT_FILE_NOT_FOUND","Agreement attachment not found.");
    await audit(client,actor,"customer.agreement.attachment_downloaded","customer",customerId,{
      agreementId, revision, fileId:id, sha256:file.sha256,
    });
  });
  return file;
}
