import { spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { call, closeDatabases, itemBody, loadHandlers, resetDatabase, seedActors, testPool, type Handlers } from "./harness";
import * as licenses from "@/app/api/platform/licenses/route";
import * as organizations from "@/app/api/platform/organizations/route";

let handlers: Handlers;
beforeAll(async () => { await resetDatabase(); handlers = await loadHandlers(); });
afterAll(closeDatabases);

it("restricts offline license installation to explicitly provisioned platform owners", async () => {
  const { admin, operator, viewer } = await seedActors(handlers);
  const organizationId = (await testPool().query("SELECT id FROM organizations")).rows[0].id as string;
  const keys = generateKeyPairSync("ed25519");
  vi.stubEnv("LICENSE_PUBLIC_KEY", keys.publicKey.export({ type: "spki", format: "pem" }).toString());
  const claims = {
    version: 1, licenseId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", organizationId,
    licenseType: "air_gapped", tier: "standard", seatLimit: 10, modules: ["inventory", "engineering"],
    issuedAt: "2026-01-01T00:00:00.000Z", activatedAt: "2026-01-02T00:00:00.000Z",
    expiresAt: "2030-01-01T00:00:00.000Z",
  };
  const signed = (value: object) => {
    const bytes = Buffer.from(JSON.stringify(value));
    return { payload: bytes.toString("base64url"), signature: sign(null, bytes, keys.privateKey).toString("base64url") };
  };
  const install = (value: object, cookie: string | null = admin.cookie) => call(licenses.POST, {
    method: "POST", path: "/api/platform/licenses", cookie, body: { organizationId, ...signed(value) },
  });
  const read = (cookie: string | null = admin.cookie) => call(licenses.GET, {
    cookie, path: `/api/platform/licenses?organizationId=${organizationId}`,
  });
  try {
    expect((await install(claims)).status).toBe(403);
    expect((await call(organizations.GET, { cookie: admin.cookie })).status).toBe(403);
    expect((await call(organizations.GET)).status).toBe(401);
    for (const [cookie, status] of [[null, 401], [admin.cookie, 403], [operator.cookie, 403], [viewer.cookie, 403]] as const) {
      expect((await read(cookie)).status).toBe(status);
      expect((await install(claims, cookie)).status).toBe(status);
    }
    const provision = (id: string) => spawnSync(process.execPath, ["scripts/grant-platform-owner.mjs", id], {
      cwd: process.cwd(), env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL, NODE_ENV: "test" }, encoding: "utf8",
    });
    const first = provision(admin.id);
    expect(first.status, first.stderr).toBe(0);
    expect(provision(admin.id).status).toBe(0);
    const external = (await testPool().query(
      `INSERT INTO users(email,display_name,password_hash,role,account_kind)
       VALUES('external-owner-fixture@example.test','External fixture','synthetic','viewer','customer') RETURNING id`,
    )).rows[0].id;
    expect(provision(external).status).toBe(1);
    expect((await testPool().query("SELECT user_id FROM platform_owners")).rows).toEqual([{user_id:admin.id}]);
    const { rows: [{ id: operatorId }] } = await testPool().query("SELECT id FROM users WHERE email=$1", [operator.email]);
    await testPool().query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='cloudforge_platform_role_test') THEN
          CREATE ROLE cloudforge_platform_role_test NOLOGIN NOSUPERUSER NOBYPASSRLS;
        END IF;
      END $$;
      GRANT USAGE ON SCHEMA public TO cloudforge_platform_role_test;
      GRANT SELECT,INSERT,UPDATE,DELETE,TRUNCATE ON platform_owners,platform_owner_events
        TO cloudforge_platform_role_test;
    `);
    const restricted = await testPool().connect();
    try {
      await restricted.query("BEGIN");
      await restricted.query("SET LOCAL ROLE cloudforge_platform_role_test");
      expect((await restricted.query("SELECT 1 FROM platform_owners WHERE user_id=$1 FOR SHARE", [admin.id])).rowCount).toBe(1);
      await restricted.query("ROLLBACK");
      const denied = [
        ["INSERT INTO platform_owners(user_id) VALUES ($1)", [operatorId]],
        ["UPDATE platform_owners SET granted_at=clock_timestamp() WHERE user_id=$1", [admin.id]],
        ["DELETE FROM platform_owners WHERE user_id=$1", [admin.id]],
        ["TRUNCATE platform_owners", []],
        ["INSERT INTO platform_owner_events(user_id,database_role,action) VALUES ($1,current_user,'granted')", [operatorId]],
      ] as const;
      for (const [statement, values] of denied) {
        await restricted.query("BEGIN");
        await restricted.query("SET LOCAL ROLE cloudforge_platform_role_test");
        await expect(restricted.query(statement,[...values])).rejects.toMatchObject({code:"42501"});
        await restricted.query("ROLLBACK");
      }
    } finally {
      await restricted.query("ROLLBACK");
      restricted.release();
    }
    expect((await testPool().query("SELECT user_id FROM platform_owners")).rows).toEqual([{user_id:admin.id}]);
    expect((await call(organizations.GET, { cookie: admin.cookie })).body.organizations)
      .toEqual([expect.objectContaining({ id: organizationId, identifier: "existing-installation" })]);
    expect(await read()).toMatchObject({ status: 200, cacheControl: "no-store", body: { license: null } });
    expect((await call(licenses.POST, {
      method: "POST", origin: null, cookie: admin.cookie, body: { organizationId, ...signed(claims) },
    })).status).toBe(403);
    const mismatch = await install({ ...claims, organizationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    expect(mismatch.status).toBe(400);
    const forged = signed(claims);
    expect((await call(licenses.POST, {
      method: "POST", cookie: admin.cookie,
      body: { organizationId, payload: forged.payload, signature: Buffer.alloc(64).toString("base64url") },
    })).status).toBe(400);
    expect((await install(claims)).status).toBe(201);
    expect((await install(claims)).status).toBe(200);
    expect((await install({ ...claims, licenseId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" })).status).toBe(409);
    const reused = await install({ ...claims, issuedAt: "2026-01-03T00:00:00.000Z", activatedAt: "2026-01-03T00:00:00.000Z" });
    expect(reused.status).toBe(409);
    expect(reused.body.code).toBe("LICENSE_ID_REUSED");
    const metadata = await read();
    expect(metadata).toMatchObject({ status: 200, cacheControl: "no-store", body: { license: { claims, timeStatus: "active" } } });
    expect(metadata.body.license).not.toHaveProperty("signature");
    expect((await testPool().query("SELECT action,actor_user_id FROM organization_license_events")).rows)
      .toEqual([{ action: "installed", actor_user_id: admin.id }]);
    expect((await testPool().query("SELECT action FROM platform_owner_events")).rows).toEqual([{ action: "granted" }]);
    const renewal = {
      ...claims, licenseId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      issuedAt: "2026-01-04T00:00:00.000Z", activatedAt: "2026-01-04T00:00:00.000Z",
      expiresAt: "2031-01-01T00:00:00.000Z", seatLimit: 20,
      modules: ["inventory", "engineering", "production"],
    };
    const concurrent = await Promise.all([install(renewal), install(renewal)]);
    expect(concurrent.map(response => response.status).sort()).toEqual([200, 201]);
    const renewed = await read();
    expect(renewed.body.license).toMatchObject({ claims: renewal, timeStatus: "active" });
    expect((await install(claims)).status).toBe(409);
    const history = await testPool().query("SELECT license_id,action,actor_user_id FROM organization_license_events ORDER BY license_id");
    expect(history.rows).toEqual([
      { license_id: claims.licenseId, action: "installed", actor_user_id: admin.id },
      { license_id: renewal.licenseId, action: "installed", actor_user_id: admin.id },
    ]);

    const inventoryPath = "/api/inventory";
    vi.stubEnv("CLOUDFORGE_LICENSE_ENFORCEMENT_REQUIRED", "true");
    const inventoryRow = itemBody({ sku: "OFFLINE-RENEWAL" });
    const saved = await call(handlers.inventory.POST, {
      method: "POST", path: inventoryPath, body: inventoryRow, cookie: admin.cookie,
    });
    expect(saved.status).toBe(201);
    const inventory = () => call(handlers.inventory.GET, { path: inventoryPath, cookie: admin.cookie });
    const nextLicense = {
      ...renewal, licenseId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      issuedAt: "2030-01-01T00:00:00.000Z", activatedAt: "2031-02-15T00:00:00.000Z",
      expiresAt: "2032-01-01T00:00:00.000Z",
    };
    const beforeActivation = await install(nextLicense);
    expect(beforeActivation).toMatchObject({ status: 400, body: { code: "LICENSE_NOT_ACTIVE" } });
    expect((await inventory()).status).toBe(200);

    vi.setSystemTime(new Date("2031-01-30T23:59:59.999Z"));
    expect((await inventory()).status).toBe(200);
    vi.setSystemTime(new Date("2031-01-31T00:00:00.000Z"));
    expect(await inventory()).toMatchObject({ status: 402, body: { code: "LICENSE_NOT_ACTIVE" } });
    expect(await install({
      ...nextLicense, activatedAt: nextLicense.issuedAt, expiresAt: "2030-02-01T00:00:00.000Z",
    })).toMatchObject({ status: 400, body: { code: "LICENSE_NOT_ACTIVE" } });
    const refusedEvents = await testPool().query(
      "SELECT count(*)::int AS count FROM organization_license_events WHERE license_id=$1", [nextLicense.licenseId],
    );
    expect(refusedEvents.rows[0].count).toBe(0);
    vi.setSystemTime(new Date(nextLicense.activatedAt));

    await testPool().query(`
      CREATE FUNCTION fail_test_license_event() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic license audit write interrupted'; END;
      $$;
      CREATE TRIGGER fail_test_license_event BEFORE INSERT ON organization_license_events
      FOR EACH ROW EXECUTE FUNCTION fail_test_license_event();
    `);
    try {
      expect(await install(nextLicense)).toMatchObject({ status: 500, body: { code: "INTERNAL_ERROR" } });
      expect((await testPool().query("SELECT 1 FROM organization_licenses WHERE license_id = $1", [nextLicense.licenseId])).rowCount).toBe(0);
      expect((await read()).body.license.claims.licenseId).toBe(renewal.licenseId);
    } finally {
      await testPool().query("DROP TRIGGER fail_test_license_event ON organization_license_events; DROP FUNCTION fail_test_license_event();");
    }
    expect(await install(nextLicense)).toMatchObject({ status: 201, body: { license: { timeStatus: "active" } } });
    expect((await testPool().query("SELECT 1 FROM organization_license_events WHERE license_id = $1", [nextLicense.licenseId])).rowCount).toBe(1);
    await testPool().query("UPDATE organizations SET status='suspended' WHERE id=$1", [organizationId]);
    expect(await inventory()).toMatchObject({ status: 401, body: { code: "UNAUTHENTICATED" } });
    await testPool().query("UPDATE organizations SET status='active' WHERE id=$1", [organizationId]);
    const recovered = await inventory();
    expect(recovered.status).toBe(200);
    expect(recovered.body).toEqual(expect.objectContaining({
      items: expect.arrayContaining([expect.objectContaining({ sku: inventoryRow.sku })]),
    }));
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
});
