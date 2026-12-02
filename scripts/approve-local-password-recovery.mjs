import pg from "pg";

const [accountId, verifiedEmail, administratorId] = process.argv.slice(2);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
if (process.env.CLOUDFORGE_RECOVERY_LOCAL_APPROVAL_REQUIRED !== "true" ||
    !process.env.DATABASE_URL || !uuid.test(accountId ?? "") || !uuid.test(administratorId ?? "") ||
    accountId === administratorId || !verifiedEmail || verifiedEmail.length > 254) {
  process.stderr.write("Disabled or invalid local password recovery approval.\n");
  process.exit(2);
}
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  await client.query("BEGIN");
  const authorized = await client.query(
    "SELECT pg_has_role(current_user, datdba, 'USAGE') AS allowed FROM pg_database WHERE datname=current_database()",
  );
  if (!authorized.rows[0]?.allowed) throw new Error("Local approval requires the database owner role.");
  const membership = await client.query(
    `SELECT m.organization_id
       FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id
       JOIN users target ON target.id=m.user_id
       JOIN organization_memberships am ON am.organization_id=m.organization_id AND am.user_id=$3
       JOIN users administrator ON administrator.id=am.user_id
      WHERE target.id=$1 AND target.email=$2 AND target.is_active AND o.status='active'
        AND administrator.is_active AND am.role='admin'
        AND (SELECT count(*) FROM organizations)=1
      FOR SHARE OF m,o,target,am,administrator`,
    [accountId, verifiedEmail, administratorId],
  );
  if (!membership.rowCount) throw new Error("Local approval requires an active single-organization administrator and account.");
  await client.query(
    `INSERT INTO auth_recovery_recipients (user_id,verified_email,local_approval_expires_at)
      VALUES($1,$2,now()+interval '15 minutes')
      ON CONFLICT (user_id) DO UPDATE SET verified_email=EXCLUDED.verified_email,
       verified_at=now(),local_approval_expires_at=EXCLUDED.local_approval_expires_at`,
    [accountId, verifiedEmail],
  );
  await client.query(
    "INSERT INTO audit_events(actor_user_id,organization_id,action,entity_type,entity_id) VALUES($1,$2,'auth.local_password_recovery_approved','user',$3)",
    [administratorId, membership.rows[0].organization_id, accountId],
  );
  await client.query("COMMIT");
  process.stdout.write("Local password recovery approved for 15 minutes.\n");
} catch {
  await client.query("ROLLBACK");
  process.stderr.write("Local password recovery approval was rejected.\n");
  process.exitCode = 1;
} finally {
  await client.end();
}
