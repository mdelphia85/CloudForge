import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const [keyPath, certificatePath, failedInstance, database] = process.argv.slice(2);
for (const container of [failedInstance, database]) assert.match(container, /^[a-f0-9]{12,64}$/);
const execute = promisify(execFile);
const docker = (...args) => execute("docker", args);
let databaseStopped = false;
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

  async function post(path, data, expected) {
    const response = await fetch(origin + path, {
      method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify(data), signal: AbortSignal.timeout(12_000),
    });
    const body = await response.json();
    assert.equal(response.status, expected, JSON.stringify(body));
    return { body, backend: response.headers.get("x-fixture-upstream") };
  }

  const asset = await post("/api/operations/assets", {
    asset_tag: "PROXY-QA", name: "Proxy maintenance fixture", customer_site: "Synthetic plant",
  }, 201);
  const plan = await post("/api/operations/maintenance/plans", {
    assetId: asset.body.id, name: "Proxy scheduled inspection", triggerType: "calendar",
    intervalDays: 1, nextDueAt: new Date(Date.now() - 60_000).toISOString(),
  }, 201);
  const scheduler = () => post("/api/operations/maintenance/scheduler", {}, 200);
  const runs = await Promise.all([scheduler(), scheduler()]);
  assert.deepEqual(new Set(runs.map(result => result.backend)), new Set(["3101", "3102"]));
  assert.equal(runs.reduce((total, result) => total + result.body.workOrdersGenerated, 0), 1);
  assert.equal((await scheduler()).body.workOrdersGenerated, 0);
  const orders = await fetch(origin + "/api/operations/maintenance/work-orders", { headers: { Cookie: cookie } });
  assert.equal(orders.status, 200);
  const { workOrders } = await orders.json();
  assert.equal(workOrders.filter(row => row.planId === plan.body.id).length, 1);
  console.log("Concurrent maintenance scheduler requests across two replicas generated exactly one work order.");
  await post("/api/operations/maintenance/plans", {
    assetId: asset.body.id, name: "Proxy retry inspection", triggerType: "calendar",
    intervalDays: 1, nextDueAt: new Date(Date.now() - 60_000).toISOString(),
  }, 201);
  const started = performance.now();
  await docker("stop", "--time", "8", failedInstance);
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 24 }, read))), new Set(["3101"]));
  console.log(JSON.stringify({ fixture: "TLS reverse proxy, shared session, read failover", requests: 48, errors: 0, stopAndFirstReadWaveMs: Math.round(performance.now() - started) }));
  const activeReads = Promise.allSettled(Array.from({ length: 24 }, read));
  databaseStopped = true;
  await docker("stop", "--time", "8", database);
  const [readyWhileDown, liveWhileDown] = await Promise.all([
    fetch(origin + "/api/health/ready", { signal: AbortSignal.timeout(12_000) }),
    fetch(origin + "/api/health", { signal: AbortSignal.timeout(12_000) }),
  ]);
  assert.equal(readyWhileDown.status, 503);
  assert.equal(liveWhileDown.status, 200);
  assert.equal(readyWhileDown.headers.get("cache-control"), "no-store");
  assert.equal(liveWhileDown.headers.get("cache-control"), "no-store");
  await Promise.all([readyWhileDown.arrayBuffer(), liveWhileDown.arrayBuffer()]);
  const affectedReads = (await activeReads).filter(result => result.status === "rejected").length;
  const unavailable = await Promise.allSettled(Array.from({ length: 4 }, read));
  assert.ok(unavailable.every(result => result.status === "rejected"));
  const interruptedSchedule = await Promise.all(Array.from({ length: 2 }, () => fetch(
    origin + "/api/operations/maintenance/scheduler", {
      method: "POST", headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      body: "{}", signal: AbortSignal.timeout(12_000),
    },
  )));
  assert.ok(interruptedSchedule.every(response => !response.ok));
  assert.ok(interruptedSchedule.some(response => response.headers.get("x-fixture-upstream") === "3101"));
  await Promise.all(interruptedSchedule.map(response => response.arrayBuffer()));
  const recovering = performance.now();
  await docker("start", database);
  databaseStopped = false;
  assert.deepEqual(await waitForBackends(1), new Set(["3101"]));
  assert.deepEqual(new Set(await Promise.all(Array.from({ length: 24 }, read))), new Set(["3101"]));
  const recoveryMs = Math.round(performance.now() - recovering);
  await docker("start", failedInstance);
  assert.deepEqual(await waitForBackends(2), new Set(["3101", "3102"]));
  assert.equal((await scheduler()).body.workOrdersGenerated, 1);
  assert.equal((await scheduler()).body.workOrdersGenerated, 0);
  console.log("A maintenance scheduler request retried after a database outage generated its due order exactly once.");
  console.log(JSON.stringify({
    fixture: "PostgreSQL interruption during authenticated reads", inFlightRequests: 24, affectedReads,
    recoveryMs, rejectedDuringOutage: unavailable.length, recoveredRequests: 24,
  }));
} finally {
  try {
    if (databaseStopped) await docker("start", database);
  } finally {
    proxy.close();
  }
}
