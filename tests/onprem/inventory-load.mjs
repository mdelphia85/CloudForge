import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

assert.equal(process.env.GITHUB_ACTIONS, "true");
assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
const origin = "http://localhost:3000";
const endpoint = "http://127.0.0.1:3000";
const session = await fetch(endpoint + "/api/auth/login", {
  method: "POST",
  headers: { Origin: origin, "Content-Type": "application/json" },
  body: JSON.stringify({
    email: "ci-owner@example.test", password: "Strong-CI-Account-2026!",
  }),
  signal: AbortSignal.timeout(10_000),
});
assert.equal(session.status, 200);
const cookie = session.headers.get("set-cookie")?.split(";")[0];
assert.ok(cookie);
await session.arrayBuffer();

const samples = [];
const errors = [];
const concurrency = 64;
const started = performance.now();
await Promise.all(Array.from({ length: concurrency }, async () => {
  for (let i = 0; i < 4; i++) {
    const began = performance.now();
    try {
      const response = await fetch(endpoint + "/api/inventory", {
        headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
      });
      assert.equal(response.status, 200, "Inventory response status: " + response.status);
      const { items } = await response.json();
      assert.ok(items.some(item => item.sku === "RESTORE-BOLT"), "Inventory response omitted the stock fixture");
      samples.push(performance.now() - began);
    } catch (error) {
      errors.push(error instanceof Error ? error.message : String(error));
    }
  }
}));
const seconds = (performance.now() - started) / 1000;
samples.sort((a, b) => a - b);
const percentile = p => samples.length ? samples[Math.ceil(p * samples.length) - 1] : null;
console.log(JSON.stringify({
  workload: "PostgreSQL container inventory smoke", concurrency, requests: 256,
  errors: errors.length, requestsPerSecond: samples.length / seconds,
  p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99),
}));
assert.equal(errors.length, 0, [...new Set(errors)].join("; "));

const windowSeconds = Number(process.env.CLOUDFORGE_LOAD_WINDOW_SECONDS ?? 4);
assert.ok(Number.isInteger(windowSeconds) && windowSeconds >= 1 && windowSeconds <= 300);
const writes = new Set();
const runId = randomUUID();
const readInventory = async () => {
  const response = await fetch(endpoint + "/api/inventory", {
    headers: { Cookie: cookie }, signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.status, 200);
  const { items } = await response.json();
  const item = items.find(row => row.sku === "RESTORE-BOLT" && row.location === "Warehouse" && row.bin === "A01");
  assert.ok(item);
  return Number(item.onHand);
};
const startingBalance = await readInventory();
for (const clients of [1, 10, 25, 50, 100, 200]) {
  const readings = [];
  const conflicts = [];
  const faults = [];
  let sequence = 0;
  const start = performance.now();
  const end = start + 1000 * windowSeconds;
  await Promise.all(Array.from({ length: clients }, async () => {
    while (performance.now() < end) {
      const index = sequence++;
      const began = performance.now();
      try {
        if (index % 20 < 2) {
          // Adjacent writers share a key to test atomic duplicate rejection.
          const key = "load-" + clients + "-" + Math.floor(index / 20);
          const response = await fetch(endpoint + "/api/inventory/movements", {
            method: "POST",
            headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
            body: JSON.stringify({
              sku: "RESTORE-BOLT", type: "receipt", quantity: "1", location: "Warehouse", bin: "A01",
              idempotencyKey: runId + "-" + key,
            }),
            signal: AbortSignal.timeout(10_000),
          });
          if (response.status === 409) {
            const data = await response.json();
            assert.equal(data.code, "DUPLICATE_MOVEMENT");
            conflicts.push(key);
          } else {
            assert.equal(response.status, 200, "Receipt response status: " + response.status);
            await response.json();
            assert.ok(!writes.has(key), "Duplicate receipt succeeded");
            writes.add(key);
          }
        } else {
          await readInventory();
        }
        readings.push(performance.now() - began);
      } catch (error) {
        faults.push(error instanceof Error ? error.message : String(error));
      }
    }
  }));
  readings.sort((a, b) => a - b);
  const at = p => readings[Math.ceil(p * readings.length) - 1] ?? null;
  console.log(JSON.stringify({
    workload: "Inventory reads and duplicate receipts", clients, windowSeconds, requests: sequence,
    errors: faults.length, expectedConflicts: conflicts.length, requestsPerSecond: sequence / ((performance.now() - start) / 1000),
    p50Ms: at(.50), p95Ms: at(.95), p99Ms: at(.99),
  }));
  assert.equal(faults.length, 0, [...new Set(faults)].join("; "));
  assert.ok(conflicts.every(key => writes.has(key)));
}
const finalBalance = await readInventory();
assert.equal(finalBalance - startingBalance, writes.size);
console.log(JSON.stringify({ committedReceipts: writes.size, startingBalance, finalBalance }));
