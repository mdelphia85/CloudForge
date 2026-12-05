import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { call, closeDatabases, loadHandlers, ORIGIN, resetDatabase, seedActors, testPool } from "./harness";
import * as requestRecovery from "@/app/api/auth/recovery/request/route";
import * as finishRecovery from "@/app/api/auth/recovery/complete/route";
import { verifyPassword } from "@/server/password";
import type { RecoveryNotice } from "@/server/recovery-delivery";

const { deferred } = vi.hoisted(() => ({ deferred: [] as Array<() => Promise<void>> }));
vi.mock("next/server", async importOriginal => ({
  ...await importOriginal<typeof import("next/server")>(),
  after: (callback: () => Promise<void>) => deferred.push(callback),
}));
const notices: RecoveryNotice[] = [];
let rejectDelivery = false;
const receiver = createServer(async (request, response) => {
  if (request.headers.authorization !== "Bearer isolated-recovery-receiver-key-for-tests") {
    response.writeHead(401).end();
    return;
  }
  let body = "";
  for await (const chunk of request) body += chunk;
  if (rejectDelivery) {
    response.writeHead(503).end();
    return;
  }
  notices.push(JSON.parse(body) as RecoveryNotice);
  response.writeHead(204).end();
});

beforeAll(async () => {
  await resetDatabase();
  await new Promise<void>(resolve => receiver.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("APP_ORIGIN", ORIGIN);
  vi.stubEnv("CLOUDFORGE_PASSWORD_RECOVERY_ENABLED", "true");
  vi.stubEnv("CLOUDFORGE_RECOVERY_DELIVERY_KEY", "isolated-recovery-receiver-key-for-tests");
  vi.stubEnv("CLOUDFORGE_RECOVERY_DELIVERY_URL", "http://127.0.0.1:" + (receiver.address() as AddressInfo).port);
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await new Promise<void>(resolve => receiver.close(() => resolve()));
  await closeDatabases();
});

const post = (handler: typeof requestRecovery.POST, body: object) => call(handler, { method: "POST", body });
const flush = async () => {
  for (const callback of deferred.splice(0)) await callback();
};
const recover = async (email: string) => {
  expect(await post(requestRecovery.POST, { email })).toMatchObject({ status: 202, body: { accepted: true } });
  await flush();
};
const allowNextRequest = () => testPool().query("UPDATE auth_password_recovery SET issued_at=now()-interval '3 minutes'");

it("delivers only to a verified address and consumes the credential atomically without changing MFA", async () => {
  const actors = await seedActors(await loadHandlers());
  await recover("nobody@example.test");
  await recover(actors.admin.email);
  expect(notices).toEqual([]);
  await testPool().query("INSERT INTO auth_recovery_recipients (user_id,verified_email) VALUES ($1,$2)",
    [actors.admin.id, actors.admin.email]);
  await testPool().query("UPDATE users SET mfa_enabled=true,mfa_secret_encrypted='isolated-preserved' WHERE id=$1",
    [actors.admin.id]);

  await recover(actors.admin.email);
  await recover(actors.admin.email);
  expect(notices).toHaveLength(1);
  const notice = notices[0];
  if (notice.kind !== "password-recovery") throw new Error("Recovery link was not delivered.");
  const token = new URLSearchParams(new URL(notice.url).hash.slice(1)).get("token")!;
  const stored = await testPool().query("SELECT token_hash FROM auth_password_recovery WHERE user_id=$1", [actors.admin.id]);
  expect(stored.rows[0].token_hash).toBe(createHash("sha256").update(token).digest("hex"));
  const password = "Replacement-Password-2026!";
  expect((await post(finishRecovery.POST, { token, password: "weak" })).status).toBe(400);

  const attempts = await Promise.all([post(finishRecovery.POST, { token, password }), post(finishRecovery.POST, { token, password })]);
  expect(attempts.map(result => result.status).sort()).toEqual([200, 400]);
  await flush();
  expect(notices[1]).toEqual({ kind: "password-recovered", recipient: actors.admin.email });
  const state = await testPool().query(
    "SELECT password_hash,mfa_enabled,mfa_secret_encrypted,session_epoch FROM users WHERE id=$1", [actors.admin.id]);
  expect(state.rows[0]).toMatchObject({ mfa_enabled: true, mfa_secret_encrypted: "isolated-preserved", session_epoch: 1 });
  expect(await verifyPassword(password, state.rows[0].password_hash)).toBe(true);
  expect((await testPool().query("SELECT 1 FROM sessions WHERE user_id=$1", [actors.admin.id])).rowCount).toBe(0);
  expect((await testPool().query("SELECT 1 FROM audit_events WHERE action='auth.password_recovered' AND entity_id=$1",
    [actors.admin.id])).rowCount).toBe(1);

  await allowNextRequest();
  rejectDelivery = true;
  await recover(actors.admin.email);
  expect((await testPool().query("SELECT consumed_at FROM auth_password_recovery WHERE user_id=$1",
    [actors.admin.id])).rows[0].consumed_at).toBeInstanceOf(Date);
  rejectDelivery = false;
  await allowNextRequest();
  await recover(actors.admin.email);
  const next = notices.at(-1)!;
  if (next.kind !== "password-recovery") throw new Error("Recovery link was not delivered.");
  const nextToken = new URLSearchParams(new URL(next.url).hash.slice(1)).get("token");
  await testPool().query("UPDATE auth_password_recovery SET expires_at=now()-interval '1 second' WHERE user_id=$1",
    [actors.admin.id]);
  expect((await post(finishRecovery.POST, { token: nextToken, password })).status).toBe(400);
});

it("requires explicit local administrator approval and consumes it on delivery", async () => {
  vi.stubEnv("CLOUDFORGE_RECOVERY_LOCAL_APPROVAL_REQUIRED", "true");
  const target = (await testPool().query("SELECT id,email FROM users WHERE role='viewer'")).rows[0];
  const administrator = (await testPool().query("SELECT id FROM users WHERE role='admin'")).rows[0];
  const count = notices.length;
  await recover(target.email);
  expect(notices).toHaveLength(count);
  expect(() => execFileSync(process.execPath, ["scripts/approve-local-password-recovery.mjs",
    target.id, target.email, target.id], { stdio: "pipe" })).toThrow();
  execFileSync(process.execPath, ["scripts/approve-local-password-recovery.mjs",
    target.id, target.email, administrator.id], { stdio: "pipe" });
  await recover(target.email);
  expect(notices).toHaveLength(count + 1);
  const notice = notices.at(-1)!;
  if (notice.kind !== "password-recovery") throw new Error("Local recovery link missing.");
  expect(notice.recipient).toBe(target.email);
  expect((await testPool().query("SELECT local_approval_expires_at FROM auth_recovery_recipients WHERE user_id=$1",
    [target.id])).rows[0].local_approval_expires_at).toBeNull();
  const credential = new URLSearchParams(new URL(notice.url).hash.slice(1)).get("token");
  expect((await post(finishRecovery.POST, { token: credential, password: "Local-Replacement-2026!" })).status).toBe(200);
  await flush();
  expect(notices.at(-1)).toEqual({ kind: "password-recovered", recipient: target.email });
});

it("keeps a generic response when rate limited, suspended, or without membership", async () => {
  vi.stubEnv("CLOUDFORGE_RECOVERY_LOCAL_APPROVAL_REQUIRED", "false");
  const admin = (await testPool().query("SELECT id,email FROM users WHERE role='admin'")).rows[0];
  const count = notices.length;
  await allowNextRequest();
  await testPool().query("UPDATE auth_recovery_budget SET requests=60,window_started_at=now()");
  await recover(admin.email);
  expect(notices).toHaveLength(count);
  await testPool().query("UPDATE auth_recovery_budget SET window_started_at=now()-interval '2 minutes'");
  await testPool().query("UPDATE users SET is_active=false WHERE id=$1", [admin.id]);
  await recover(admin.email);
  expect(notices).toHaveLength(count);
  await testPool().query("UPDATE users SET is_active=true WHERE id=$1", [admin.id]);
  await testPool().query("DELETE FROM organization_memberships WHERE user_id=$1", [admin.id]);
  await recover(admin.email);
  expect(notices).toHaveLength(count);
  expect((await post(finishRecovery.POST, {
    token: "Z".repeat(43), password: "Invalid-Credential-2026!",
  })).body.code).toBe("INVALID_RECOVERY");
});
