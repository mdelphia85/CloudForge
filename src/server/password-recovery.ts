import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { inTransaction } from "@/server/db";
import { HttpError } from "@/server/errors";
import { clearLoginFailures } from "@/server/login-rate-limit";
import { hashPassword, isValidPassword } from "@/server/password";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const invalid = () => new HttpError(400, "INVALID_RECOVERY", "This recovery link is invalid or expired.");

async function audit(client: PoolClient, userId: string, action: string) {
  await client.query(
    `INSERT INTO audit_events (actor_user_id, organization_id, action, entity_type, entity_id)
     SELECT NULL, organization_id, $2, 'user', $1
     FROM organization_memberships WHERE user_id=$1`, [userId, action],
  );
}

export async function issuePasswordRecovery(value: unknown) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!email || email.length > 254) return null;
  const localApprovalRequired = process.env.CLOUDFORGE_RECOVERY_LOCAL_APPROVAL_REQUIRED === "true";
  return inTransaction(async client => {
    const budget = await client.query(
      `INSERT INTO auth_recovery_budget (window_started_at, requests) VALUES (now(), 1)
       ON CONFLICT (singleton) DO UPDATE SET
         requests=CASE WHEN auth_recovery_budget.window_started_at <= now()-interval '1 minute'
                       THEN 1 ELSE auth_recovery_budget.requests+1 END,
         window_started_at=CASE WHEN auth_recovery_budget.window_started_at <= now()-interval '1 minute'
                                THEN now() ELSE auth_recovery_budget.window_started_at END
       WHERE auth_recovery_budget.requests<60 OR auth_recovery_budget.window_started_at <= now()-interval '1 minute'
       RETURNING singleton`,
    );
    if (!budget.rowCount) return null;
    const user = await client.query<{ id: string; session_epoch: number }>(
      `SELECT u.id,u.session_epoch FROM users u
       JOIN auth_recovery_recipients r ON r.user_id=u.id AND r.verified_email=u.email
       WHERE u.email=$1 AND u.is_active
         AND (NOT $2::boolean OR r.local_approval_expires_at>now()) AND EXISTS (
         SELECT 1 FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id
         WHERE m.user_id=u.id AND o.status='active')
       FOR UPDATE OF u,r`, [email, localApprovalRequired],
    );
    if (!user.rowCount) return null;
    const { id, session_epoch } = user.rows[0];
    const token = randomBytes(32).toString("base64url");
    const result = await client.query(
      `INSERT INTO auth_password_recovery (user_id, token_hash, session_epoch, expires_at)
       VALUES ($1,$2,$3,now()+interval '20 minutes')
       ON CONFLICT (user_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,
         session_epoch=EXCLUDED.session_epoch, issued_at=now(), expires_at=EXCLUDED.expires_at, consumed_at=NULL
       WHERE auth_password_recovery.issued_at <= now()-interval '2 minutes'
       RETURNING user_id`, [id, hashToken(token), session_epoch],
    );
    if (!result.rowCount) return null;
    if (localApprovalRequired) {
      await client.query("UPDATE auth_recovery_recipients SET local_approval_expires_at=NULL WHERE user_id=$1", [id]);
    }
    await audit(client, id, "auth.password_recovery_requested");
    return { recipient: email, token };
  });
}

export async function discardUndeliveredRecovery(token: string) {
  // Keep the issuance timestamp so delivery failures do not bypass throttling.
  await inTransaction(async client => {
    await client.query(
      "UPDATE auth_password_recovery SET consumed_at=now() WHERE token_hash=$1 AND consumed_at IS NULL",
      [hashToken(token)],
    );
  });
}

export async function completePasswordRecovery(token: unknown, password: unknown): Promise<string> {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw invalid();
  if (!isValidPassword(password)) {
    throw new HttpError(400, "INVALID_PASSWORD", "Use 14 to 256 characters with upper- and lowercase letters, a number, and a symbol.");
  }
  const digest = hashToken(token);
  return inTransaction(async client => {
    // Lock the account before touching the token, matching the issuance lock order.
    const user = await client.query<{ id: string; email: string; session_epoch: number }>(
      `SELECT u.id,u.email,u.session_epoch FROM users u
       JOIN auth_password_recovery p ON p.user_id=u.id
       JOIN auth_recovery_recipients r ON r.user_id=u.id AND r.verified_email=u.email
       WHERE p.token_hash=$1 AND p.issued_at>=r.verified_at AND u.is_active AND EXISTS (
         SELECT 1 FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id
         WHERE m.user_id=u.id AND o.status='active')
       FOR UPDATE OF u`, [digest],
    );
    if (!user.rowCount) throw invalid();
    const { id, email, session_epoch } = user.rows[0];
    const membership = await client.query(
      `SELECT 1 FROM organization_memberships m
       JOIN organizations o ON o.id=m.organization_id
       JOIN auth_recovery_recipients r ON r.user_id=m.user_id
       WHERE m.user_id=$1 AND o.status='active' AND r.verified_email=$2
       LIMIT 1 FOR SHARE OF m,o,r`, [id, email],
    );
    if (!membership.rowCount) throw invalid();
    const consumed = await client.query(
      `UPDATE auth_password_recovery SET consumed_at=now()
       WHERE user_id=$1 AND token_hash=$2 AND session_epoch=$3
       AND consumed_at IS NULL AND expires_at>now()`, [id, digest, session_epoch],
    );
    if (!consumed.rowCount) throw invalid();
    await client.query("UPDATE users SET password_hash=$1,session_epoch=session_epoch+1 WHERE id=$2",
      [await hashPassword(password), id]);
    await client.query("DELETE FROM sessions WHERE user_id=$1", [id]);
    await clearLoginFailures(email, client);
    await audit(client, id, "auth.password_recovered");
    return email;
  });
}
