import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";

const input = JSON.parse(process.argv[2]);
const origin = process.env.APP_ORIGIN;
const email = "airgap-admin@example.test";
const file = Buffer.from([0, 1, 254, 255]);

async function request(path, status, body, cookie) {
  const response = await fetch(`http://${hostname()}:3000${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Origin: origin, ...(body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, status, path);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(response.headers.get("x-powered-by"), null);
  return { data: await response.json(), cookie: response.headers.get("set-cookie")?.split(";")[0] };
}

function totp(secret, offset = 0) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = [...secret].map(character => alphabet.indexOf(character).toString(2).padStart(5, "0")).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(byte => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + offset));
  const hash = createHmac("sha1", key).update(counter).digest();
  const value = hash.readUInt32BE(hash.at(-1) & 15) & 0x7fffffff;
  return String(value % 1_000_000).padStart(6, "0");
}

if (input.phase === "bootstrap") {
  const { data, cookie } = await request("/api/auth/bootstrap", 201, {
    email, password: input.password, displayName: "Offline QA administrator",
    bootstrapToken: readFileSync(process.env.BOOTSTRAP_ADMIN_TOKEN_FILE, "utf8").trim(),
  });
  await request("/api/inventory", 403, undefined, cookie);
  const { data: setup } = await request("/api/auth/mfa/setup", 200, { password: input.password }, cookie);
  const { data: enrollment } = await request("/api/auth/mfa/verify", 200, { code: totp(setup.secret) }, cookie);
  assert.ok(enrollment.recoveryCodes.length > 1);
  console.log(JSON.stringify({ userId: data.user.id, secret: setup.secret, recoveryCodes: enrollment.recoveryCodes.slice(0, 2) }));
} else {
  const { cookie, data } = await request("/api/auth/login", 200, {
    email, password: input.password, mfaCode: input.secret ? totp(input.secret, 1) : input.recoveryCode,
  });
  assert.equal(data.user.mfaEnabled, true);
  if (input.phase === "restore") {
    assert.equal(data.user.organizationId, input.organizationId);
    assert.equal(data.user.role, "admin");
    assert.equal(data.user.mfaRecoveryAuthenticated, false);
  }
  let revisionId = input.revisionId;
  if (input.phase === "activate") {
    await request("/api/inventory", 402, undefined, cookie);
    await request("/api/platform/licenses", 201, input.license, cookie);
    await request("/api/inventory", 201, {
      sku: "AIRGAP-BOOT", name: "Offline fixture", category: "Parts", location: "Warehouse",
      bin: "A01", unit: "ea", onHand: "2", reorder: "1",
    }, cookie);
    const { data: project } = await request("/api/operations/projects", 201, {
      code: "AIRGAP", name: "Offline recovery fixture", customer: "Synthetic customer",
    }, cookie);
    const upload = new FormData();
    upload.set("title", "Offline PLC recovery fixture");
    upload.set("kind", "plc");
    upload.set("projectId", project.id);
    upload.set("file", new File([file], "restore.acd"));
    const { data: revision } = await request("/api/engineering/uploads", 201, upload, cookie);
    revisionId = revision.revisionId;
    console.log(JSON.stringify({ revisionId }));
  }
  const { data: inventory } = await request("/api/inventory", 200, undefined, cookie);
  assert.ok(inventory.items.some(item => item.sku === "AIRGAP-BOOT"));
  assert.ok(revisionId);
  const download = await fetch(`http://${hostname()}:3000/api/engineering/revisions/${revisionId}`, {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
  });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), file);
  assert.equal(download.headers.get("x-file-sha256"), createHash("sha256").update(file).digest("hex"));
}
