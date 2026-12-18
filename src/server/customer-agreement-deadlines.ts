import "server-only";
import type { AuthenticatedUser } from "@/server/auth";
import { requireAgreementCustomer } from "@/server/customer-agreements";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { audit, parseDate, requireOperationsRole, requireUuid } from "@/server/phase4/shared";

type DeadlineKind = "renewal" | "expiration";
type Deadline = {
  customerId: string;
  companyName: string;
  agreementId: string;
  code: string;
  title: string;
  revision: number;
  kind: DeadlineKind;
  dueOn: string;
  overdue: boolean;
};

function deadlineKind(input: unknown): DeadlineKind {
  if (input !== "renewal" && input !== "expiration") throw new HttpError(400,"INVALID_DEADLINE","Choose renewal or expiration.");
  return input;
}

// Only the currently approved revision is actionable. Neither unpublished
// revisions nor acknowledgements on older revisions can affect the queue.
const approvedAgreement = `
  customer_agreements a
  JOIN customers c ON (c.organization_id,c.id)=(a.organization_id,a.customer_id)
  JOIN customer_agreement_revisions r ON (r.organization_id,r.customer_id,r.agreement_id,r.revision)=
    (a.organization_id,a.customer_id,a.id,a.approved_revision)
  CROSS JOIN LATERAL (VALUES ('renewal',r.renew_on),('expiration',r.expires_on)) d(kind,due_on)
`;
const utcToday = "(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date";

export async function listAgreementDeadlines(user: AuthenticatedUser, query: URLSearchParams) {
  requireOperationsRole(user);
  const days = query.get("days") ?? "30";
  if (!["7","30","60","90"].includes(days)) throw new HttpError(400,"INVALID_DEADLINE_WINDOW","Choose 7, 30, 60 or 90 days.");
  const after = query.get("after");
  let cursor: [string | null, string | null, string | null, DeadlineKind | null] = [null,null,null,null];
  if (after !== null) {
    const parts = after.split(",");
    const dueOn = parseDate(parts[0],"Deadline cursor");
    if (parts.length !== 4 || !dueOn) throw new HttpError(400,"INVALID_DEADLINE_CURSOR","Reload the deadline list.");
    cursor = [dueOn,requireUuid(parts[1],"Customer"),requireUuid(parts[2],"Agreement"),deadlineKind(parts[3])];
  }
  return inTransaction(async client => {
    const { rows } = await client.query<Deadline>(
      `SELECT a.customer_id AS "customerId",c.company_name AS "companyName",a.id AS "agreementId",
          a.code,r.title,r.revision,d.kind,d.due_on::text AS "dueOn",(d.due_on<${utcToday}) AS overdue
       FROM ${approvedAgreement}
       WHERE a.organization_id=$1 AND a.archived_at IS NULL AND c.status<>'archived'
         AND d.due_on<=${utcToday}+$3::int
         AND ($4::date IS NULL OR (d.due_on,a.customer_id,a.id,d.kind)>($4,$5::uuid,$6::uuid,$7::text))
         AND NOT EXISTS (
           SELECT 1 FROM customer_agreement_deadline_acknowledgements ack
           WHERE (ack.organization_id,ack.customer_id,ack.agreement_id,ack.revision,ack.kind,ack.user_id)=
             (a.organization_id,a.customer_id,a.id,r.revision,d.kind,$2::uuid)
         )
       ORDER BY d.due_on,a.customer_id,a.id,d.kind LIMIT 26`,
      [user.organizationId,user.id,days,...cursor],
    );
    const last = rows[24];
    return {
      reminders: rows.slice(0,25),
      next: rows.length > 25 ? [last.dueOn,last.customerId,last.agreementId,last.kind].join(",") : null,
    };
  });
}

export async function acknowledgeAgreementDeadline(user: AuthenticatedUser, body: Record<string, unknown>) {
  requireOperationsRole(user);
  const customerId = requireUuid(body.customerId,"Customer");
  const id = requireUuid(body.agreementId,"Agreement");
  const kind = deadlineKind(body.kind);
  const revision = body.revision;
  if (typeof revision !== "number" || !Number.isInteger(revision) || revision < 1 || revision > 2_147_483_647) {
    throw new HttpError(400,"INVALID_REVISION","Choose a valid approved revision.");
  }
  return inTransaction(async client => {
    const key = [user.organizationId,customerId,id,kind];
    await requireAgreementCustomer(client,[user.organizationId,customerId],true);
    const { rows: [deadline] } = await client.query<{ revision: number; due_on: string }>(
      `SELECT r.revision,d.due_on::text
       FROM ${approvedAgreement}
       WHERE (a.organization_id,a.customer_id,a.id,d.kind)=($1,$2,$3,$4)
         AND a.archived_at IS NULL AND c.status<>'archived' AND d.due_on<=${utcToday}+90
       FOR SHARE OF a`,key,
    );
    if (!deadline) throw new HttpError(404,"DEADLINE_NOT_FOUND","Agreement deadline not found.");
    if (deadline.revision !== revision) {
      throw new HttpError(409,"AGREEMENT_CONFLICT","A different revision is approved. Refresh the deadline list.");
    }
    const receipt = await client.query(
      `INSERT INTO customer_agreement_deadline_acknowledgements(organization_id,customer_id,agreement_id,kind,revision,user_id)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING acknowledged_at`,
      [...key,revision,user.id],
    );
    if (receipt.rowCount) {
      await audit(client,user,"customer.agreement.deadline_acknowledged","customer",customerId,
        { agreementId: id, revision, kind, dueOn: deadline.due_on });
    }
    return { acknowledged: true };
  });
}
