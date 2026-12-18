import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import nextEnv from "@next/env";
import pg from "pg";

nextEnv.loadEnvConfig(process.cwd());
const { Pool } = pg;
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL must be set before running migrations.");
}

const pool = new Pool({ connectionString });
let lockClient;
let locked = false;
let migrationName;
try {
  lockClient = await pool.connect();
  await lockClient.query("SELECT pg_advisory_lock(208451190)");
  locked = true;
  await lockClient.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const directory = join(process.cwd(), "migrations");
  const files = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  for (const name of files) {
    migrationName = name;
    const alreadyApplied = await lockClient.query("SELECT 1 FROM schema_migrations WHERE name = $1", [name]);
    if (alreadyApplied.rowCount) continue;

    const sql = await readFile(join(directory, name), "utf8");
    try {
      await lockClient.query("BEGIN");
      await lockClient.query(sql);
      await lockClient.query("INSERT INTO schema_migrations (name) VALUES ($1)", [name]);
      await lockClient.query("COMMIT");
      console.log(`Applied ${name}`);
    } catch (error) {
      try {
        await lockClient.query("ROLLBACK");
      } catch {
        console.error("Migration rollback failed.");
      }
      throw error;
    }
  }
} catch (error) {
  const code = typeof error?.code === "string" && /^[0-9A-Z]{5}$/.test(error.code)
    ? " (SQLSTATE " + error.code + ")" : "";
  console.error(migrationName ? `Migration ${migrationName} failed${code}.` : `Database migration setup failed${code}.`);
  process.exitCode = 1;
} finally {
  if (lockClient) {
    try {
      if (locked) await lockClient.query("SELECT pg_advisory_unlock(208451190)");
    } catch {
      console.error("Unable to release the database migration lock.");
      process.exitCode = 1;
    } finally {
      lockClient.release();
    }
  }
  await pool.end();
}
