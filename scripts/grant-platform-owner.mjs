import nextEnv from "@next/env";
import pg from "pg";

nextEnv.loadEnvConfig(process.cwd());
const userId = process.argv[2];
if (process.argv.length !== 3 || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(userId ?? "")) {
  throw new Error("Provide exactly one existing user UUID.");
}
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL must be configured.");

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const client = await pool.connect();
try {
  await client.query("BEGIN");
  const authority = await client.query(
    "SELECT pg_has_role(current_user, datdba, 'USAGE') AS allowed FROM pg_database WHERE datname=current_database()",
  );
  if (!authority.rows[0]?.allowed) throw new Error("Granting platform access requires the database owner role.");
  const user = await client.query(
    `SELECT id FROM users u WHERE id=$1 AND is_active AND COALESCE(to_jsonb(u)->>'account_kind','staff')='staff' FOR UPDATE`,
    [userId],
  );
  if (!user.rowCount) throw new Error("The selected active staff account does not exist.");
  const grant = await client.query("INSERT INTO platform_owners (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
  if (grant.rowCount) {
    await client.query(
      "INSERT INTO platform_owner_events (user_id, database_role, action) VALUES ($1, current_user, 'granted')",
      [userId],
    );
  }
  await client.query("COMMIT");
  console.log(grant.rowCount ? "Platform owner granted to the selected staff account." : "The staff account already has platform-owner access.");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  client.release();
  await pool.end();
}
