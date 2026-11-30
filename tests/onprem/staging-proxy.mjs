import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { setTimeout } from "node:timers/promises";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const [keyPath, certificatePath, failedInstance] = process.argv.slice(2);
assert.match(failedInstance, /^[a-f0-9]{12,64}$/);
const origin = "https://localhost:3443";
const ports = [3101, 3102];
let targetIndex = 0;
const proxy = createServer({
  key: readFileSync(keyPath), cert: readFileSync(certificatePath), minVersion: "TLSv1.2",
}, (incoming, outgoing) => {
  const first = targetIndex++ % ports.length;
  const method = incoming.method;
  function forward(index, retry) {
    const upstream = request({
      hostname: "127.0.0.1", port: ports[index], path: incoming.url, method,
      headers: { ...incoming.headers, "x-forwarded-proto": "https", "x-forwarded-host": "localhost:3443" },
    }, response => {
      outgoing.writeHead(response.statusCode, { ...response.headers, "x-fixture-upstream": String(ports[index]) });
      response.pipe(outgoing);
    });
    upstream.setTimeout(8000, () => upstream.destroy());
    upstream.on("error", () => {
      if (retry && !outgoing.headersSent && (method === "GET" || method === "HEAD")) {
        forward(1 - index, false);
      } else if (!outgoing.headersSent) {
        outgoing.writeHead(502).end();
      } else {
        outgoing.destroy();
      }
    });
    if (method === "GET" || method === "HEAD") upstream.end();
    else incoming.pipe(upstream);
  }
  forward(first, true);
});

async function waitForBackends(expected) {
  const seen = new Set();
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = await fetch(origin + "/api/health/ready", { signal: AbortSignal.timeout(10_000) });
    if (response.status === 200) seen.add(response.headers.get("x-fixture-upstream"));
    await response.arrayBuffer();
    if (seen.size === expected) return seen;
    await setTimeout(500);
  }
  assert.fail("TLS proxy did not reach the expected ready backends");
}

try {
  await new Promise((resolve, reject) => proxy.once("error", reject).listen(3443, resolve));
  assert.deepEqual(await waitForBackends(2), new Set(["3101", "3102"]));
  const session = await fetch(origin + "/api/auth/login", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ email: "ci-owner@example.test", password: "Strong-CI-Account-2026!" }),
  });
  assert.equal(session.status, 200);
  const sessionHeader = session.headers.get("set-cookie");
  assert.match(sessionHeader, /; Secure/i);
  assert.match(sessionHeader, /; HttpOnly/i);
  assert.match(sessionHeader, /; SameSite=strict/i);
  const cookie = sessionHeader.split(";")[0];
  await session.arrayBuffer();

  async function read() {
    const response = await fetch(origin + "/api/inventory", {
      headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    const { items } = await response.json();
    assert.ok(items.some(item => item.sku === "RESTORE-BOLT"));
    return response.headers.get("x-fixture-upstream");
  }
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 24 }, read))), new Set(["3101", "3102"]));
  const started = performance.now();
  execFileSync("docker", ["stop", "--time", "8", failedInstance], { stdio: "ignore" });
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 24 }, read))), new Set(["3101"]));
  console.log(JSON.stringify({ fixture: "TLS reverse proxy, shared session, read failover", requests: 48, errors: 0, stopAndFirstReadWaveMs: Math.round(performance.now() - started) }));
} finally {
  proxy.close();
}
