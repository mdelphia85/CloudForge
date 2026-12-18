import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID, sign } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";

const [keyPath, baselineImage] = process.argv.slice(2);
assert.ok(keyPath, "Pass the path to the disposable fixture signing key.");
const project = "cloudforge-airgap-test-" + randomBytes(5).toString("hex");
const password = "Airgap9!" + randomBytes(18).toString("hex");
const clientScript = readFileSync(new URL("./fresh-airgap-client.mjs", import.meta.url));
const env = {
  ...process.env,
  APP_ORIGIN: "http://localhost:3000",
  CLOUDFORGE_MULTI_ORGANIZATION_ENABLED: "false",
  CLOUDFORGE_CLAMAV_MAX_SIGNATURE_AGE_DAYS: "30",
};

function docker(args, input) {
  const result = spawnSync("docker", args, { env, input, maxBuffer: 10 * 1024 * 1024 });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

const composeArgs = [
  "compose", "-p", project, "-f", "compose.yaml", "-f", "deploy/onprem/compose.airgap.yaml",
  "-f", "deploy/onprem/compose.offline-scanner.yaml", "--profile", "commercial",
];
const compose = (args, input) => docker([...composeArgs, ...args], input);
const temporary = mkdtempSync(join(tmpdir(), "cloudforge-binary-test-"));
const override = join(temporary, "baseline.yaml");
if (baselineImage) {
  assert.equal(baselineImage, "cloudforge-rollback-fixture:development");
  writeFileSync(override, JSON.stringify({
    services: { cloudforge: { image: baselineImage }, "cloudforge-migrate": { image: baselineImage } },
  }));
}
const baseline = (args, input) => baselineImage
  ? docker([ ...composeArgs.slice(0, -2), "-f", override, ...composeArgs.slice(-2), ...args ], input)
  : compose(args, input);
const exec = (service, args, input) => compose(["exec", "-T", service, ...args], input);
const clientArgs = (phase, data = {}) => [
  "node", "--input-type=module", "-", JSON.stringify({ phase, password, ...data }),
];
const app = (phase, data) => exec("cloudforge", clientArgs(phase, data), clientScript).toString().trim();
const db = (args, input) => exec("postgres", [
  "sh", "-ec", 'export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec "$@"', "sh", ...args,
], input);
const sql = (statement, database = "cloudforge", variables = []) => db([
  "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "cloudforge_admin", "-d", database, ...variables,
], statement).toString().trim();

async function health(expected, run = args => exec("cloudforge", args), path = "/api/health/ready") {
  // A stopped container may blackhole TCP until the app's 5 s pool timeout.
  const probe = 'fetch("http://"+require("node:os").hostname()+":3000"+process.argv[1],{signal:AbortSignal.timeout(8000)}).then(r=>console.log(r.status)).catch(()=>process.exitCode=1)';
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if (Number(run(["node", "-e", probe, path]).toString().trim()) === expected) return;
    } catch {
      // The application process may still be starting.
    }
    await setTimeout(1000);
  }
  assert.fail(path + " did not return HTTP " + expected);
}

try {
  baseline(["up", "-d", "--no-build", "--pull", "never"]);
  assert.equal(docker(["network", "inspect", project + "_internal", "--format", "{{.Internal}}"]).toString().trim(), "true");
  for (const service of ["cloudforge", "postgres", "clamav"]) {
    const container = compose(["ps", "-q", service]).toString().trim();
    const settings = JSON.parse(docker(["inspect", "--format", "{{json .NetworkSettings}}", container]));
    assert.deepEqual(Object.keys(settings.Networks), [project + "_internal"]);
    assert.ok(Object.values(settings.Ports ?? {}).every(port => port === null));
    assert.doesNotMatch(exec(service, ["cat", "/proc/net/route"]).toString(), /^\S+\s+00000000\s/m);
  }
  await health(200);
  assert.match(exec("clamav", ["clamdscan", "--version"]).toString(), /ClamAV \S+\/\d+\//);
  const migrationCount = readdirSync("migrations").filter(file => file.endsWith(".sql")).length;
  const baselineMigrationCount = baselineImage ? 21 : migrationCount;
  assert.equal(Number(sql("SELECT count(*) FROM schema_migrations;")), baselineMigrationCount);
  assert.equal(sql("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='cloudforge_app';"), "f|f");
  assert.equal(sql("SELECT count(*) FROM users;"), "0");
  console.log("Fresh air-gap project applied all migrations with an internal-only network and a ready scanner.");

  const { userId, recoveryCodes, secret } = JSON.parse(app("bootstrap"));
  if (baselineImage) {
    sql(`
      INSERT INTO platform_owners(user_id) VALUES (:'owner');
      INSERT INTO platform_owner_events(user_id,database_role,action) VALUES (:'owner',current_user,'granted');
    `, "cloudforge", ["-v", "owner=" + userId]);
  } else {
    const grant = ["run", "--rm", "--no-deps", "--pull", "never", "cloudforge-migrate",
      "node", "deploy/onprem/migrate.mjs", "--grant-platform-owner", userId];
    assert.match(compose(grant).toString(), /Platform owner granted/);
    assert.match(compose(grant).toString(), /already has platform-owner access/);
    assert.equal(sql("SELECT count(*) FROM platform_owner_events WHERE action='granted';"), "1");
    console.log("Offline platform-owner enrollment and safe retry verified through the installer.");
  }
  const organizationId = sql("SELECT id FROM organizations WHERE identifier='existing-installation';");
  const now = Date.now();
  const issuedAt = new Date(now - 60_000).toISOString();
  const modules = baselineImage ? ["inventory", "projects", "engineering"] :
    ["inventory", "projects", "engineering", "purchasing", "equipment", "telemetry", "crm", "field_service", "production"];
  const claims = {
    version: 1, licenseId: randomUUID(), organizationId, licenseType: "air_gapped", tier: "test",
    seatLimit: baselineImage ? 2 : 3, modules, issuedAt, activatedAt: issuedAt,
    expiresAt: new Date(now + 86_400_000).toISOString(),
  };
  const bytes = Buffer.from(JSON.stringify(claims));
  const license = {
    organizationId, payload: bytes.toString("base64url"),
    signature: sign(null, bytes, readFileSync(keyPath)).toString("base64url"),
  };
  const { revisionId, operational } = JSON.parse(app("activate", {
    recoveryCode: recoveryCodes[0], license, currentCandidate: !baselineImage,
  }));
  compose(["restart", "cloudforge"]);
  await health(200);
  app("verify", { recoveryCode: recoveryCodes[1], revisionId, operational });
  console.log("Administrator enrollment, MFA login, offline license activation, and licensed inventory persistence verified.");
  if (!baselineImage) {
    assert.equal(sql("SELECT count(*) FROM offline_license_clock;"),"1");
    assert.equal(sql("SELECT has_table_privilege('cloudforge_app','offline_license_clock','UPDATE');"),"f");
    const marker = sql("UPDATE offline_license_clock SET observed_through=clock_timestamp()+interval '1 hour' RETURNING observed_through;");
    compose(["restart","cloudforge"]);
    await health(503);
    await health(200,undefined,"/api/health");
    app("clockRollback",{recoveryCode:recoveryCodes[2],organizationId});
    assert.equal(sql("SELECT observed_through FROM offline_license_clock;"),marker);
    sql("UPDATE offline_license_clock SET observed_through=clock_timestamp();");
    await health(200);
    console.log("An isolated future clock checkpoint survived application restart, denied offline reads and administration, and denied app-role writes.");
  }

  compose(["stop", "clamav"]);
  await health(503);
  compose(["start", "clamav"]);
  await health(200);
  console.log("Application readiness failed closed during scanner outage and recovered after scanner restart.");

  compose(["stop", "postgres"]);
  await health(503);
  await health(200, undefined, "/api/health");
  compose(["start", "postgres"]);
  await health(200);
  console.log("PostgreSQL outage caused a readiness failure while liveness stayed available. Readiness recovered after restart.");

  const backupStarted = Date.now();
  const backup = db(["pg_dump", "-U", "cloudforge_admin", "-Fc", "cloudforge"]);
  assert.ok(backup.length > 0);
  if (baselineImage) {
    compose(["run", "--rm", "--no-deps", "--pull", "never", "cloudforge-migrate"]);
    compose(["up", "-d", "--no-deps", "--no-build", "--pull", "never", "--force-recreate", "cloudforge"]);
    await health(200);
    assert.equal(Number(sql("SELECT count(*) FROM schema_migrations;")), migrationCount);
    assert.equal(sql("SELECT relforcerowsecurity FROM pg_class WHERE oid='audit_events'::regclass;"), "t");
    app("restore", { secret, organizationId, revisionId });
    const candidate = compose(["ps", "-q", "cloudforge"]).toString().trim();
    assert.equal(docker(["inspect", "--format", "{{.Config.Image}}", candidate]).toString().trim(), "cloudforge-onprem:local");
    console.log("Candidate binary verified authenticated access to the development baseline data after migrations.");
  }
  const restoreStarted = Date.now();
  const restored = "cloudforge_offline_restore_test";
  db(["createdb", "-U", "cloudforge_admin", restored]);
  db(["pg_restore", "-U", "cloudforge_admin", "--exit-on-error", "-d", restored], backup);
  assert.equal(Number(sql("SELECT count(*) FROM schema_migrations;", restored)), baselineMigrationCount);
  assert.equal(sql("SELECT sku FROM inventory_items ORDER BY sku;", restored),
    operational ? "AIRGAP-BOOT\nAIRGAP-PRODUCTION-PART" : "AIRGAP-BOOT");
  assert.equal(sql("SELECT count(*) FROM organization_licenses;", restored), "1");
  if (operational) assert.equal(sql("SELECT count(*) FROM offline_license_clock;",restored),"1");
  assert.equal(sql("SELECT count(*) FROM users WHERE mfa_enabled;", restored), operational ? "3" : "1");
  assert.equal(sql("SELECT count(*) FROM organization_memberships WHERE role='admin';", restored), "1");
  assert.equal(sql("SELECT count(*) FROM engineering_revisions WHERE sha256=encode(sha256(file_data),'hex');", restored), operational ? "2" : "1");
  assert.equal(sql("SELECT count(*) FROM projects WHERE code='AIRGAP';", restored), "1");
  if (operational) {
    assert.equal(sql(`
      SELECT s.on_hand::text FROM inventory_stock s JOIN inventory_items i ON i.id=s.item_id
       WHERE i.sku='AIRGAP-BOOT' AND s.location='Warehouse' AND s.bin='A01';`, restored), "5.000");
    assert.equal(sql(`
      SELECT count(*) FROM purchase_receipts r JOIN purchase_order_lines l ON l.id=r.purchase_order_line_id
        JOIN purchase_orders p ON p.id=l.purchase_order_id WHERE p.po_number='AIRGAP-PO';`, restored), "2");
    assert.equal(sql(`
      SELECT count(*) FROM customer_quotes q
        JOIN customer_opportunities o ON (o.organization_id,o.customer_id,o.id)=(q.organization_id,q.customer_id,q.opportunity_id)
        JOIN projects p ON p.organization_id=q.organization_id AND p.id=q.project_id AND p.customer_id=q.customer_id
        JOIN field_service_jobs s ON s.organization_id=q.organization_id AND s.id=q.service_job_id
        JOIN customer_quote_portal_decisions d ON (d.organization_id,d.customer_id,d.quote_id,d.revision)
          =(q.organization_id,q.customer_id,q.id,q.portal_revision)
        JOIN customer_quote_publications publication ON (publication.organization_id,publication.customer_id,publication.quote_id,publication.revision)
          =(d.organization_id,d.customer_id,d.quote_id,d.revision)
        JOIN customer_portal_accounts a ON (a.organization_id,a.customer_id,a.user_id)=(d.organization_id,d.customer_id,d.actor_id)
       WHERE q.quote_number='AIRGAP-QUOTE' AND q.portal_revision=2 AND q.status='accepted'
         AND d.outcome='accepted' AND q.decision_reference='Customer portal decision '||d.id::text
         AND o.stage='won' AND p.code='AIRGAP-QUOTE-PROJECT' AND s.status='closed'
         AND s.closed_at IS NOT NULL AND s.closed_by IS NOT NULL;`,
    restored), "1");
    assert.equal(sql(`
      SELECT count(*) FROM field_service_jobs s JOIN customers c
        ON c.organization_id=s.organization_id AND c.id=s.portal_customer_id
       WHERE c.code='AIRGAP-CUSTOMER' AND s.status='closed' AND s.portal_request_key='airgap-portal-service-request'
         AND s.closed_at IS NOT NULL AND s.closed_by IS NOT NULL;`,
    restored), "1");
    assert.equal(sql(`
      SELECT count(*) FROM field_service_labor_events e JOIN field_service_jobs j
        ON (j.organization_id,j.id)=(e.organization_id,e.service_job_id)
       WHERE j.status='closed' AND e.minutes=45 AND e.amount=66.8426 AND e.currency='USD';`,
    restored),"2");
    assert.equal(sql(`
      SELECT w.status,w.completed_by<>w.verified_by,r.status,p.status,count(c.id),sum(c.amount)::text
        FROM maintenance_work_orders w
        JOIN inventory_reservations r ON r.organization_id=w.organization_id AND r.maintenance_work_order_id=w.id
        JOIN purchase_requests p ON p.organization_id=w.organization_id AND p.maintenance_work_order_id=w.id
        JOIN maintenance_work_order_cost_events c ON c.organization_id=w.organization_id AND c.work_order_id=w.id
       WHERE w.title='Offline equipment inspection'
       GROUP BY w.status,w.completed_by,w.verified_by,r.status,p.status;`,
    restored), "closed|t|released|received|2|0.0000");
    assert.equal(sql(`
      SELECT count(*) FROM maintenance_work_orders w
        JOIN maintenance_plans p ON (p.organization_id,p.id)=(w.organization_id,w.plan_id)
        JOIN maintenance_work_order_checklist c ON (c.organization_id,c.work_order_id)=(w.organization_id,w.id)
       WHERE p.name='Reviewed offline preventive plan' AND w.status='scheduled'
         AND p.next_due_at=w.due_at+interval '30 days' AND c.label='Record the review.' AND c.required;`,
    restored), "1");
  }
  assert.ok(Number(sql("SELECT count(*) FROM audit_events;", restored)) > 0);
  const restoredAt = Number(sql("SELECT (extract(epoch FROM created_at)*1000)::bigint FROM inventory_items WHERE sku='AIRGAP-BOOT';", restored));
  const restoreApp = baseline(["run", "-d", "--no-deps", "-e", "DB_NAME=" + restored, "cloudforge"]).toString().trim();
  try {
    await health(200, args => docker(["exec", "-i", restoreApp, ...args]));
    docker(["exec", "-i", restoreApp, ...clientArgs("restore", { secret, organizationId, revisionId, operational })], clientScript);
    if (baselineImage) {
      assert.equal(docker(["inspect", "--format", "{{.Config.Image}}", restoreApp]).toString().trim(), baselineImage);
      console.log("Development baseline binary verified on a restored pre-upgrade database.");
    }
    if (operational) console.log("Fresh candidate reconciled customer, facilities, contacts, equipment, maintenance, purchasing, inventory, quote conversions, published agreements, scanned documents and portal service after restart and restoration.");
    console.log("Restored app verified authenticator login, organization membership, active license, and retained inventory.");
    console.log(JSON.stringify({ recoveryTimeMs: Date.now() - restoreStarted, newestFixtureAgeAtBackupMs: backupStarted - restoredAt }));
  } finally {
    docker(["rm", "-f", restoreApp]);
  }
} catch (error) {
  console.error(compose(["logs", "--tail=40"]).toString());
  throw error;
} finally {
  try { compose(["down", "-v", "--remove-orphans"]); } finally { rmSync(temporary, { recursive: true, force: true }); }
}
