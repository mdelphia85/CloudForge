import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [evidence, sha, ref] = process.argv.slice(2);
assert.ok(evidence, "The evidence directory is required.");
assert.match(sha ?? "", /^[0-9a-f]{40}$/, "The exact candidate SHA is required.");
const capacity = ref === "qualification/cloudforge-capacity";
assert.ok(capacity || ref === "qualification/cloudforge-endurance", "Unknown qualification profile.");

const limit = 500;
const profiles = capacity
  ? [1, 2].flatMap(replicas => [50, 100, 200].flatMap(clients => ["a", "b"].map(repeat => ({
      folder: `capacity-${clients}-prepared-${replicas}-${repeat}`, replicas, clients, seconds: 30,
    }))))
  : [{ folder: ".", replicas: 1, clients: 50, seconds: 7200 }];

const results = profiles.map(({ folder, replicas, clients, seconds }) => {
  const readRecords = file =>
    readFileSync(join(evidence, folder, file + ".jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  const [run] = readRecords("run");
  const [summary] = readRecords("summary");
  const [reconciliation] = readRecords("reconciliation");
  assert.equal(run.sha, sha, folder);
  assert.equal(run.clients, clients, folder);
  assert.equal(run.replicas, replicas, folder);
  assert.equal(run.seconds, seconds, folder);
  assert.equal(run.pilot, capacity, folder);
  assert.equal(run.preparedAuthorizationReads, true, folder);
  assert.equal(run.databasePoolSize, 10, folder);
  assert.equal(run.poolPerReplica, 10 / replicas, folder);
  assert.equal(summary.completed, true, folder);
  assert.ok(summary.measuredMs >= seconds * 1000, folder);
  assert.equal(summary.unexpectedErrors, 0, folder);
  assert.ok(summary.requests > 0 && summary.measuredByReplica.length === replicas
    && summary.measuredByReplica.every(count => count > 0), folder);
  assert.ok(Number.isFinite(summary.p95Ms) && summary.p95Ms > 0, folder);
  assert.equal(reconciliation.passed, true, folder);
  assert.equal(reconciliation.tenants.length, 2, folder);
  return { profile: folder, replicas, clients, p95Ms: summary.p95Ms, meetsObjective: summary.p95Ms <= limit };
});

const qualifyingReplicas = [...new Set(profiles.map(profile => profile.replicas))]
  .filter(replicas => results.filter(result => result.replicas === replicas).every(result => result.meetsObjective));
console.log(JSON.stringify({ sha, objectiveP95Ms: limit, qualifyingReplicas, results }, null, 2));
assert.ok(qualifyingReplicas.length, `No measured topology met the ${limit} ms P95 objective in every required window.`);
