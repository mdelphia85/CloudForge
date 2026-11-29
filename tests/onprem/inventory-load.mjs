import assert from "node:assert/strict";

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
