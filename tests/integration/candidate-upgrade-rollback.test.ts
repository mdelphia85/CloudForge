import { spawn } from "node:child_process";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import pg from "pg";
import { expect, it, vi } from "vitest";
import * as setup from "@/app/api/auth/mfa/setup/route";
import * as verify from "@/app/api/auth/mfa/verify/route";
import * as uploads from "@/app/api/engineering/uploads/route";
import * as download from "@/app/api/engineering/revisions/[id]/route";
import * as licenses from "@/app/api/platform/licenses/route";
import { totpAt } from "@/server/mfa";
import { assertSafeTestDatabaseUrl } from "./database-guard";
import { call, closeDatabases, itemBody, loadHandlers, ORIGIN, runMigrations, seedActors, STRONG_PASSWORD, testPool } from "./harness";

it("upgrades a populated pre-022 schema and restores the pre-upgrade database snapshot", async () => {
  const source = new URL(assertSafeTestDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL }));
  const snapshot = new URL(source);
  snapshot.pathname = "/cloudforge_rollback_test_" + randomUUID().replaceAll("-", "");
  assertSafeTestDatabaseUrl({ TEST_DATABASE_URL: snapshot.href, DATABASE_URL: source.href });
  const control = new URL(source);
  control.pathname = "/postgres";
  const maintenance = new pg.Client({ connectionString: control.href });
  const temporary = await mkdtemp(join(tmpdir(), "cloudforge-migration-test-"));
  const previousMigrations = join(temporary, "migrations");
  const auditMigration = "022_tenant_audit_visibility.sql";
  let snapshotCreated = false;
  try {
    await maintenance.connect();
    const sourceName = maintenance.escapeIdentifier(decodeURIComponent(source.pathname.slice(1)));
    const snapshotName = maintenance.escapeIdentifier(snapshot.pathname.slice(1));
    await mkdir(previousMigrations);
    const migrations = await readdir("migrations");
    for (const name of migrations.filter(name => name.endsWith(".sql") && name < auditMigration)) {
      await copyFile(join("migrations", name), join(previousMigrations, name));
    }
    await testPool().query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
    const previous = runMigrations(temporary);
    expect(previous.status, previous.output).toBe(0);
    expect(previous.output).toContain("021_mfa_device_recovery.sql");

    const h = await loadHandlers();
    const { admin } = await seedActors(h);
    const organizationId = (await testPool().query("SELECT id FROM organizations")).rows[0].id as string;
    const keys = generateKeyPairSync("ed25519");
    vi.stubEnv("LICENSE_PUBLIC_KEY", keys.publicKey.export({ type: "spki", format: "pem" }).toString());
    vi.stubEnv("CLOUDFORGE_MFA_ENCRYPTION_KEY", createHash("sha256").update(randomUUID()).digest("hex"));
    const enrollment = await call(setup.POST, { method: "POST", cookie: admin.cookie, body: { password: STRONG_PASSWORD } });
    expect(enrollment.status).toBe(200);
    const secret = enrollment.body.secret as string;
    const counter = Math.floor(Date.now() / 30_000);
    const confirmed = await call(verify.POST, { method: "POST", cookie: admin.cookie, body: { code: totpAt(secret, counter) } });
    expect(confirmed.status).toBe(200);
    const login = (mfaCode: string) => call(h.login.POST, {
      method: "POST", body: { email: admin.email, password: STRONG_PASSWORD, mfaCode },
    });
    const initial = await login(confirmed.body.recoveryCodes[0]);
    expect(initial.status).toBe(200);
    await testPool().query("INSERT INTO platform_owners(user_id) VALUES($1)", [admin.id]);
    const licenseId = randomUUID();
    const issuedAt = new Date(Date.now() - 60_000).toISOString();
    const payload = Buffer.from(JSON.stringify({
      version: 1, licenseId, organizationId, licenseType: "air_gapped", tier: "fixture", seatLimit: 5,
      modules: ["inventory", "engineering"], issuedAt, activatedAt: issuedAt,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    }));
    const installed = await call(licenses.POST, {
      method: "POST", path: "/api/platform/licenses", cookie: initial.sessionCookie,
      body: { organizationId, payload: payload.toString("base64url"), signature: sign(null, payload, keys.privateKey).toString("base64url") },
    });
    expect(installed.status).toBe(201);
    expect((await call(h.inventory.POST, {
      method: "POST", cookie: initial.sessionCookie, body: itemBody({ sku: "UPGRADE-FIXTURE" }),
    })).status).toBe(201);
    const projectId = (await testPool().query(
      "INSERT INTO projects(code,name,customer,created_by) VALUES ('UPGRADE','Upgrade rehearsal','Fixture',$1) RETURNING id",
      [admin.id],
    )).rows[0].id as string;
    const file = new Uint8Array([0, 1, 254, 255]);
    const form = new FormData();
    form.set("kind", "plc");
    form.set("title", "Upgrade rehearsal program");
    form.set("projectId", projectId);
    form.set("file", new File([file], "upgrade.acd"));
    const uploaded = await uploads.POST(new Request(ORIGIN + "/api/engineering/uploads", {
      method: "POST", headers: { Origin: ORIGIN, Cookie: initial.sessionCookie! }, body: form,
    }));
    expect(uploaded.status).toBe(201);
    const { revisionId } = await uploaded.json() as { revisionId: string };

    await testPool().query(`
      DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='cloudforge_upgrade_probe_test') THEN
          CREATE ROLE cloudforge_upgrade_probe_test NOLOGIN NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;
      GRANT USAGE ON SCHEMA public TO cloudforge_upgrade_probe_test;
      GRANT SELECT ON inventory_items TO cloudforge_upgrade_probe_test;
    `);
    await closeDatabases();
    await maintenance.query(`CREATE DATABASE ${snapshotName} TEMPLATE ${sourceName}`);
    snapshotCreated = true;
    await writeFile(join(previousMigrations, auditMigration), "CREATE TABLE upgrade_probe(value integer); SELECT 1 / 0;");
    const failed = runMigrations(temporary);
    expect(failed.status).not.toBe(0);
    expect(failed.output).toContain(`Migration ${auditMigration} failed (SQLSTATE 22012).`);
    expect(failed.output).not.toContain("division by zero");
    const rolledBack = await testPool().query(
      "SELECT to_regclass('upgrade_probe') AS probe, EXISTS(SELECT FROM schema_migrations WHERE name=$1) AS applied",
      [auditMigration],
    );
    expect(rolledBack.rows[0]).toEqual({ probe: null, applied: false });
    expect((await call(h.ready.GET)).status).toBe(503);

    const upgraded = runMigrations();
    expect(upgraded.status, upgraded.output).toBe(0);
    expect(upgraded.output).toContain("Applied " + auditMigration);
    expect((await call(h.ready.GET)).status).toBe(200);
    const policies = await testPool().query("SELECT relforcerowsecurity FROM pg_class WHERE oid='audit_events'::regclass");
    expect(policies.rows[0].relforcerowsecurity).toBe(true);

    const verifyApplication = async () => {
      const authenticated = await login(totpAt(secret, Math.floor(Date.now() / 30_000) + 1));
      expect(authenticated).toMatchObject({
        status: 200, body: { user: { organizationId, mfaEnabled: true, mfaRecoveryAuthenticated: false } },
      });
      const cookie = authenticated.sessionCookie!;
      const license = await call(licenses.GET, { path: "/api/platform/licenses?organizationId=" + organizationId, cookie });
      expect(license).toMatchObject({ status: 200, body: { license: { timeStatus: "active", claims: { licenseId } } } });
      const inventory = await call(h.inventory.GET, { cookie });
      expect(inventory.body.items).toEqual(expect.arrayContaining([expect.objectContaining({ sku: "UPGRADE-FIXTURE" })]));
      const response = await download.GET(new Request(ORIGIN + "/api/engineering/revisions/" + revisionId, {
        headers: { Cookie: cookie },
      }), { params: Promise.resolve({ id: revisionId }) });
      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(file);

      const restricted = new pg.Client({ connectionString: process.env.DATABASE_URL });
      await restricted.connect();
      try {
        await restricted.query("BEGIN");
        await restricted.query("SET LOCAL ROLE cloudforge_upgrade_probe_test");
        await restricted.query("SELECT set_config('cloudforge.organization_id',$1,true)", [randomUUID()]);
        expect((await restricted.query("SELECT sku FROM inventory_items")).rows).toEqual([]);
        await restricted.query("SELECT set_config('cloudforge.organization_id',$1,true)", [organizationId]);
        expect((await restricted.query("SELECT sku FROM inventory_items")).rows).toEqual([{ sku: "UPGRADE-FIXTURE" }]);
        await restricted.query("ROLLBACK");
      } finally {
        await restricted.end();
      }
    };
    await verifyApplication();
    await closeDatabases();
    vi.stubEnv("DATABASE_URL", snapshot.href);
    expect((await call(h.ready.GET)).status).toBe(503);
    await verifyApplication();

    // Simulate a database error in the disposable restored snapshot.
    const restoredDatabase = new pg.Client({ connectionString: snapshot.href });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await restoredDatabase.connect();
      await restoredDatabase.query("ALTER TABLE schema_migrations RENAME TO unavailable_migration_history");
      expect(await call(h.ready.GET)).toMatchObject({
        status: 503, body: { status: "not_ready", service: "cloud-forge" },
      });
      expect(log.mock.calls).toEqual([["Readiness check failed."]]);
    } finally {
      log.mockRestore();
      await restoredDatabase.end();
    }
  } finally {
    try {
      await closeDatabases();
      if (snapshotCreated) await maintenance.query("DROP DATABASE " + maintenance.escapeIdentifier(snapshot.pathname.slice(1)));
    } finally {
      vi.unstubAllEnvs();
      await maintenance.end();
      await rm(temporary, { recursive: true, force: true });
    }
  }
}, 60_000);

it("recovers a disconnected migration and serializes fresh schema bootstrap", async () => {
  const connection = new URL(assertSafeTestDatabaseUrl({ TEST_DATABASE_URL: process.env.TEST_DATABASE_URL }));
  const target = new URL(connection);
  const database = "cloudforge_interrupt_test_" + randomUUID().replaceAll("-", "");
  target.pathname = "/" + database;
  assertSafeTestDatabaseUrl({ TEST_DATABASE_URL: target.href, DATABASE_URL: connection.href });
  connection.pathname = "/postgres";
  const controller = new pg.Client({ connectionString: connection.href });
  const temporary = await mkdtemp(join(tmpdir(), "cloudforge-interrupt-test-"));
  const directory = join(temporary, "migrations");
  const fixtures = new pg.Client({ connectionString: target.href });
  const migration = join(directory, "001_interrupt_fixture.sql");
  const runner = (name: string) => {
    const url = new URL(target);
    url.searchParams.set("application_name", name);
    const child = spawn(process.execPath, [join(process.cwd(), "scripts/migrate.mjs")], {
      cwd: temporary, env: { ...process.env, DATABASE_URL: url.href, NODE_ENV: "test" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", chunk => { output += String(chunk); });
    child.stderr.on("data", chunk => { output += String(chunk); });
    return new Promise<{status: number | null; output: string}>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", status => resolve({ status, output }));
    });
  };

  let created = false;
  try {
    await controller.connect();
    await controller.query("CREATE DATABASE " + controller.escapeIdentifier(database));
    created = true;
    await fixtures.connect();
    await mkdir(directory);
    await writeFile(migration, "CREATE TABLE interrupted_probe(marker text); SELECT pg_sleep(10);");
    const interrupted = runner("cf_interrupted_migration");
    let disconnected = false;
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await controller.query<{terminated: boolean}>(
        "SELECT pg_terminate_backend(pid) AS terminated FROM pg_stat_activity " +
        "WHERE datname=$1 AND application_name='cf_interrupted_migration' AND wait_event='PgSleep'", [database],
      );
      if (result.rows[0]?.terminated) {
        disconnected = true;
        break;
      }
      await setTimeout(75);
    }
    expect(await interrupted).toMatchObject({ status: 1 });
    expect(disconnected).toBe(true);
    expect((await fixtures.query(
      "SELECT to_regclass('interrupted_probe') AS probe, (SELECT count(*)::int FROM schema_migrations) AS applied",
    )).rows).toEqual([{ probe: null, applied: 0 }]);

    await fixtures.query("DROP TABLE schema_migrations");
    await writeFile(migration, "CREATE TABLE interrupted_probe(marker text); SELECT pg_sleep(0.2);");
    const retries = await Promise.all([runner("cf_migrate_first"), runner("cf_migrate_second")]);
    expect(retries.map(result => result.status), retries.map(result => result.output).join("\n")).toEqual([0, 0]);
    expect(retries.filter(result => result.output.includes("Applied 001_interrupt_fixture.sql"))).toHaveLength(1);
    expect((await fixtures.query("SELECT name FROM schema_migrations")).rows).toEqual([{ name: "001_interrupt_fixture.sql" }]);
  } finally {
    try {
      await fixtures.end();
      if (created) await controller.query("DROP DATABASE " + controller.escapeIdentifier(database) + " WITH (FORCE)");
    } finally {
      await controller.end();
      await rm(temporary, { recursive: true, force: true });
    }
  }
}, 40_000);
