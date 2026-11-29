import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID, sign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

const keyPath = process.argv[2];
assert.ok(keyPath, "Pass the path to the disposable fixture signing key.");
const project = "cloudforge-airgap-test-" + randomBytes(5).toString("hex");
const password = "Airgap9!" + randomBytes(18).toString("hex");
const clientScript = readFileSync(new URL("./fresh-airgap-client.mjs", import.meta.url));
const env = {
  ...process.env,
  APP_ORIGIN: "http://localhost:3000",
  CLOUDFORGE_MULTI_ORGANIZATION_ENABLED: "false",
  CLOUDFORGE_MFA_REQUIRED: "true",
  CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED: "true",
  CLOUDFORGE_CLAMAV_HOST: "clamav",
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
const exec = (service, args, input) => compose(["exec", "-T", service, ...args], input);
const app = (phase, data = {}) => exec("cloudforge", [
  "node", "--input-type=module", "-", JSON.stringify({ phase, password, ...data }),
], clientScript).toString().trim();
const db = (args, input) => exec("postgres", [
  "sh", "-ec", 'export PGPASSWORD="$(cat /run/secrets/postgres_admin_password)"; exec "$@"', "sh", ...args,
], input);
const sql = (statement, database = "cloudforge", variables = []) => db([
  "psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "cloudforge_admin", "-d", database, ...variables,
], statement).toString().trim();

async function ready(expected) {
  const probe = 'fetch("http://"+require("node:os").hostname()+":3000/api/health/ready",{signal:AbortSignal.timeout(3000)}).then(r=>console.log(r.status)).catch(()=>process.exitCode=1)';
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      if (Number(exec("cloudforge", ["node", "-e", probe]).toString().trim()) === expected) return;
    } catch {
      // The application process may still be starting.
    }
    await setTimeout(1000);
  }
  assert.fail("Readiness did not return HTTP " + expected);
}

try {
  compose(["up", "-d", "--no-build", "--pull", "never"]);
  assert.equal(docker(["network", "inspect", project + "_internal", "--format", "{{.Internal}}"]).toString().trim(), "true");
  for (const service of ["cloudforge", "postgres", "clamav"]) {
    const container = compose(["ps", "-q", service]).toString().trim();
    const settings = JSON.parse(docker(["inspect", "--format", "{{json .NetworkSettings}}", container]));
    assert.deepEqual(Object.keys(settings.Networks), [project + "_internal"]);
    assert.ok(Object.values(settings.Ports ?? {}).every(port => port === null));
    assert.doesNotMatch(exec(service, ["cat", "/proc/net/route"]).toString(), /^\S+\s+00000000\s/m);
  }
  await ready(200);
  assert.match(exec("clamav", ["clamdscan", "--version"]).toString(), /ClamAV \S+\/\d+\//);
  const migrationCount = readdirSync("migrations").filter(file => file.endsWith(".sql")).length;
  assert.equal(Number(sql("SELECT count(*) FROM schema_migrations;")), migrationCount);
  assert.equal(sql("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname='cloudforge_app';"), "f|f");
  assert.equal(sql("SELECT count(*) FROM users;"), "0");
  console.log("Fresh air-gap project applied all migrations with an internal-only network and a ready scanner.");

  const { userId, recoveryCodes } = JSON.parse(app("bootstrap"));
  sql(`
    INSERT INTO platform_owners(user_id) VALUES (:'owner');
    INSERT INTO platform_owner_events(user_id,database_role,action) VALUES (:'owner',current_user,'granted');
  `, "cloudforge", ["-v", "owner=" + userId]);
  const organizationId = sql("SELECT id FROM organizations WHERE identifier='existing-installation';");
  const now = Date.now();
  const issuedAt = new Date(now - 60_000).toISOString();
  const claims = {
    version: 1, licenseId: randomUUID(), organizationId, licenseType: "air_gapped", tier: "test",
    seatLimit: 2, modules: ["inventory"], issuedAt, activatedAt: issuedAt,
    expiresAt: new Date(now + 86_400_000).toISOString(),
  };
  const bytes = Buffer.from(JSON.stringify(claims));
  const license = {
    organizationId, payload: bytes.toString("base64url"),
    signature: sign(null, bytes, readFileSync(keyPath)).toString("base64url"),
  };
  app("activate", { recoveryCode: recoveryCodes[0], license });
  compose(["restart", "cloudforge"]);
  await ready(200);
  app("verify", { recoveryCode: recoveryCodes[1] });
  console.log("Administrator enrollment, MFA login, offline license activation, and licensed inventory persistence verified.");

  compose(["stop", "clamav"]);
  await ready(503);
  compose(["start", "clamav"]);
  await ready(200);
  console.log("Application readiness failed closed during scanner outage and recovered after scanner restart.");

  const backup = db(["pg_dump", "-U", "cloudforge_admin", "-Fc", "cloudforge"]);
  assert.ok(backup.length > 0);
  db(["createdb", "-U", "cloudforge_admin", "cloudforge_offline_restore_test"]);
  db(["pg_restore", "-U", "cloudforge_admin", "--exit-on-error", "-d", "cloudforge_offline_restore_test"], backup);
  const restored = "cloudforge_offline_restore_test";
  assert.equal(sql("SELECT sku FROM inventory_items;", restored), "AIRGAP-BOOT");
  assert.equal(sql("SELECT count(*) FROM organization_licenses;", restored), "1");
  assert.equal(sql("SELECT count(*) FROM users WHERE mfa_enabled;", restored), "1");
  console.log("Backup and restore inside the isolated project preserved inventory, license, and MFA enrollment rows.");
} catch (error) {
  console.error(compose(["logs", "--tail=40"]).toString());
  throw error;
} finally {
  compose(["down", "-v", "--remove-orphans"]);
}
