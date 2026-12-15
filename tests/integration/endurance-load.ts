import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, createWriteStream, mkdirSync, readFileSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { STRONG_PASSWORD, testPool } from "./harness";

type Tenant = {
  id: string; email: string; location: string; cookie: string; receipts: number; planId: string;
  customerId: string; assetId: string; workRequests: number; crmActivities: number; reports: number;
};
type RequestOptions = { cookie?: string; data?: object; status?: number; method?: "PATCH" };
const origin = "http://127.0.0.1:3024";
const sku = "ENDURANCE-FIXTURE";
const reads = [
  "/api/inventory", "/api/operations/purchase-orders", "/api/operations/projects",
  "/api/operations/documents", "/api/operations/production/resources",
  "/api/operations/maintenance/work-orders", "/api/operations/service",
  "/api/operations/analytics/reliability", "/api/operations/overview",
  "/api/operations/phase3/options", "/api/auth/organization", "/api/customers",
];

export async function runEndurance(root: string, ids: [string, string], firstEmail: string, seconds: number) {
  const short = process.env.CLOUDFORGE_ENDURANCE_PILOT === "true";
  assert.ok(Number.isInteger(seconds) && (short ? seconds >= 10 && seconds <= 120 : seconds === 7200));
  const output = process.env.CLOUDFORGE_ENDURANCE_EVIDENCE;
  assert.ok(output, "A dedicated evidence directory is required.");
  const evidenceDirectory = output;
  mkdirSync(output, { recursive: true });
  const record = (name: string, value: object) =>
    appendFileSync(join(evidenceDirectory, name + ".jsonl"), JSON.stringify(value) + "\n");
  const tenants: Tenant[] = ids.map((id, index) => ({
    id, email: index ? "second-tenant-admin@example.test" : firstEmail,
    location: "Endurance Plant " + index, cookie: "", receipts: 0, planId: "",
    customerId: "", assetId: "", workRequests: 0, crmActivities: 0, reports: 0,
  }));
  const clients = short ? Number(process.env.CLOUDFORGE_ENDURANCE_PILOT_CLIENTS ?? "4") : 50;
  assert.ok([4,50,100,200].includes(clients), "Pilot client count must be 4, 50, 100 or 200.");
  const replicas = Number(process.env.CLOUDFORGE_ENDURANCE_REPLICAS ?? "1");
  assert.ok(replicas === 1 || (short && replicas === 2), "Two replicas are supported for the controlled capacity comparison.");
  const poolTotal = Number(process.env.CLOUDFORGE_ENDURANCE_POOL_SIZE ?? "10");
  const poolPerReplica = poolTotal / replicas;
  assert.ok(Number.isInteger(poolPerReplica) && poolPerReplica >= 1 && poolPerReplica <= 50);
  const ports = Array.from({ length: replicas }, (_, index) => 3024 + index);
  const measuredByReplica = ports.map(() => 0);
  let nextReplica = 0;
  const database = testPool();
  const protocol = await database.query("SELECT current_setting('server_version') AS version, pg_current_wal_lsn() AS wal");
  assert.match(protocol.rows[0].version, /^18\.7\b/);
  const diskMiB = () => {
    const disk = statfsSync(root);
    return disk.bavail * disk.bsize / 1024 ** 2;
  };
  const linuxCounter = (path: string) => {
    try { return readFileSync(path, "utf8").trim(); }
    catch { return null; }
  };
  assert.ok(diskMiB() >= (short ? 64 : 6144), "Insufficient post-build free disk.");
  record("run", { sha: process.env.CANDIDATE_SHA ?? null, database: protocol.rows[0].version, clients, seconds,
    productionBuild: "Next.js standalone", postBuildDiskMiB: diskMiB(), pilot: short,
    databasePoolSize: poolTotal, poolPerReplica, replicas,
    preparedAuthorizationReads: process.env.DATABASE_PREPARE_READS === "true",
    cpuQuota: linuxCounter("/sys/fs/cgroup/cpu.max"), memoryLimit: linuxCounter("/sys/fs/cgroup/memory.max"),
    readRoutes: [...reads, "/api/customers/[id]", "/api/operations/analytics/questions"],
    controlledWorkOrderWrites: true, controlledCrmActivityWrites: true });

  let children: ChildProcess[] = [];
  async function startReplica(index: number) {
    const port = ports[index];
    const name = index === 0 ? "application.log" : "application-" + port + ".log";
    const log = createWriteStream(join(evidenceDirectory, name), { flags: "a" });
    const processServer = spawn(process.execPath, ["--import", "./tests/integration/endurance-pool-probe.mjs", ".next/standalone/server.js"], {
      cwd: root, stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(port),
        APP_ORIGIN: origin, NEXT_TELEMETRY_DISABLED: "1", DATABASE_POOL_SIZE: String(poolPerReplica),
        CLOUDFORGE_ENDURANCE_POOL_METRICS: join(evidenceDirectory, "pool.jsonl") },
    });
    children[index] = processServer;
    processServer.stdout?.pipe(log, { end: false });
    processServer.stderr?.pipe(log, { end: false });
    processServer.once("close", () => log.end());
    for (let attempt = 0; attempt < 60; attempt++) {
      if (processServer.exitCode !== null) break;
      try {
        await request("/api/health", {}, index);
        return;
      } catch { await pause(500); }
    }
    throw new Error("Standalone production app failed readiness on port " + port);
  }
  async function start() {
    const results = await Promise.allSettled(ports.map((_, index) => startReplica(index)));
    for (const result of results) if (result.status === "rejected") throw result.reason;
  }
  async function stop() {
    await Promise.all(children.map(async child => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const done = once(child, "exit");
      child.kill("SIGTERM");
      await done;
    }));
    children = [];
  }
  async function request(path: string, options: RequestOptions = {}, replica = nextReplica++ % replicas) {
    const headers = new Headers();
    if (options.cookie) headers.set("Cookie", options.cookie);
    if (options.data) {
      headers.set("Origin", origin);
      headers.set("Content-Type", "application/json");
    }
    const response = await fetch("http://127.0.0.1:" + ports[replica] + path, {
      method: options.method ?? (options.data ? "POST" : "GET"), headers,
      body: options.data ? JSON.stringify(options.data) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const body = await response.json();
    assert.equal(response.status, options.status ?? 200, path + " " + String(body?.code ?? ""));
    return { body, cookie: response.headers.get("set-cookie")?.split(";")[0] };
  }

  const bins = new Uint32Array(10_001);
  const routeSamples = new Map<string, { bins: Uint32Array; count: number }>();
  let requests = 0;
  let denials = 0;
  let duplicates = 0;
  let measuredMs = 0;
  let activeSince = 0;
  let failure: unknown;
  const recordWork = async (path: string, options: RequestOptions) => {
    const before = performance.now();
    const replica = nextReplica++ % replicas;
    const result = await request(path, options, replica);
    const elapsed = Math.min(10_000, Math.ceil(performance.now() - before));
    bins[elapsed]++;
    requests++;
    measuredByReplica[replica]++;
    const route = path.startsWith("/api/customers/") ? "/api/customers/[id]" : path;
    const method = options.method ?? (options.data ? "POST" : "GET");
    const key = `${method} ${route} ${options.status ?? 200}`;
    let samples = routeSamples.get(key);
    if (!samples) {
      samples = { bins: new Uint32Array(bins.length), count: 0 };
      routeSamples.set(key, samples);
    }
    samples.bins[elapsed]++;
    samples.count++;
    return result;
  };
  async function profile() {
    assert.ok(diskMiB() >= (short ? 48 : 2048), "Disk safety floor reached.");
    const result = await database.query(
      `SELECT pg_database_size(current_database()) AS database_bytes,
        pg_wal_lsn_diff(pg_current_wal_lsn(), $1) AS wal_bytes,
        (SELECT COALESCE(sum(size),0) FROM pg_ls_waldir()) AS wal_directory_bytes,
        count(*) AS app_connections, count(*) FILTER (WHERE state='active') AS active,
        count(*) FILTER (WHERE wait_event_type='Lock') AS lock_waiters
      FROM pg_stat_activity WHERE datname=current_database() AND usename='cloudforge_e2e_test'`,
      [protocol.rows[0].wal],
    );
    const appProcesses = children.map(child => {
      const pid = child.pid;
      assert.ok(pid);
      const status = readFileSync("/proc/" + pid + "/status", "utf8");
      const stat = readFileSync("/proc/" + pid + "/stat", "utf8").split(") ").at(-1)?.split(" ");
      return { pid, rssKiB: Number(status.match(/^VmRSS:\s+(\d+)/m)?.[1]), cpuTicks: Number(stat?.[11]) + Number(stat?.[12]) };
    });
    const driver = process.cpuUsage();
    record("resources", { elapsedMs: measuredMs + (activeSince ? performance.now() - activeSince : 0), requests, diskMiB: diskMiB(),
      appPid: appProcesses[0].pid, appRssKiB: appProcesses.reduce((sum, app) => sum + app.rssKiB, 0),
      appCpuTicks: appProcesses.reduce((sum, app) => sum + app.cpuTicks, 0), appProcesses,
      loadDriverRssBytes: process.memoryUsage.rss(), loadDriverCpuMicros: driver.user + driver.system,
      cgroupCpu: linuxCounter("/sys/fs/cgroup/cpu.stat"), cgroupMemoryBytes: linuxCounter("/sys/fs/cgroup/memory.current"),
      ...result.rows[0] });
  }
  const verifyScope = async (tenant: Tenant, result: Awaited<ReturnType<typeof request>>) => {
    assert.equal(result.body.selectedOrganizationId, tenant.id);
    assert.deepEqual(result.body.organizations.map((value: { id: string }) => value.id), [tenant.id]);
  };
  try {
    await start();
    for (const tenant of tenants) {
      const login = await request("/api/auth/login", { data: { email: tenant.email, password: STRONG_PASSWORD } });
      assert.ok(login.cookie);
      tenant.cookie = login.cookie;
      await verifyScope(tenant, await request("/api/auth/organization", { cookie: tenant.cookie }));
      await request("/api/inventory", { cookie: tenant.cookie, status: 201, data: {
        sku, name: tenant.location, category: "Parts", unit: "ea", reorder: "0", onHand: "0",
        location: tenant.location, bin: "Q",
      } });
      const project = await request("/api/operations/projects", { cookie: tenant.cookie, status: 201, data: {
        code: "ENDURANCE-PROJECT", name: tenant.location, customer: "Synthetic qualification",
      } });
      const asset = await request("/api/operations/assets", { cookie: tenant.cookie, status: 201, data: {
        asset_tag: "ENDURANCE-ASSET", name: tenant.location, customer_site: tenant.location, project_id: project.body.id,
      } });
      tenant.assetId = asset.body.id;
      const account = await request("/api/customers", { cookie: tenant.cookie, status: 201, data: {
        code: "ENDURANCE-CUSTOMER", company_name: tenant.location, status: "active",
      } });
      tenant.customerId = account.body.id;
      const plan = await request("/api/operations/maintenance/plans", { cookie: tenant.cookie, status: 201, data: {
        assetId: asset.body.id, name: "Endurance maintenance plan", triggerType: "calendar", intervalDays: 7,
        nextDueAt: new Date(Date.now() - 3_600_000).toISOString(),
      } });
      tenant.planId = plan.body.id;
      await request("/api/operations/production", { cookie: tenant.cookie, status: 201, data: {
        project_id: project.body.id, job_code: "ENDURANCE-JOB", title: tenant.location, planned_qty: "2",
      } });
      await request("/api/operations/service", { cookie: tenant.cookie, status: 201, data: {
        title: tenant.location, asset_id: asset.body.id, project_id: project.body.id,
      } });
      const supplier = await request("/api/operations/suppliers", { cookie: tenant.cookie, status: 201, data: {
        code: "ENDURANCE-SUP", name: tenant.location,
      } });
      await request("/api/operations/purchase-orders", { cookie: tenant.cookie, status: 201, data: {
        poNumber: "ENDURANCE-PO", supplierId: supplier.body.id, lines: [{ sku, quantity: "1", unitPrice: "1" }],
      } });
    }
    const warmup = performance.now();
    while (performance.now() - warmup < (short ? 1000 : 60_000)) {
      await Promise.all(tenants.map(tenant => request("/api/inventory", { cookie: tenant.cookie })));
    }
    record("run", { actualWarmupMs: performance.now() - warmup });
    await profile();
    for (let phase = 0; phase < 2; phase++) {
      const started = performance.now();
      activeSince = started;
      const end = started + seconds * 500;
      let sampleInFlight: Promise<void> | undefined;
      const timer = setInterval(() => {
        if (!sampleInFlight) sampleInFlight = profile().catch(error => { failure ??= error; }).finally(() => { sampleInFlight = undefined; });
      }, short ? 2000 : 30_000);
      try {
        await Promise.all(Array.from({ length: clients }, async (_, index) => {
          const tenant = tenants[index % tenants.length];
          let nextWrite = 0;
          try {
            for (let step = index; !failure && performance.now() < end; step++) {
              if (performance.now() >= nextWrite && index < 2) {
                nextWrite = performance.now() + (short ? 2000 : 15_000);
                const data = { sku, type: "receipt", quantity: "1", location: tenant.location,
                  bin: "Q", idempotencyKey: "endurance-" + phase + "-" + index + "-" + step };
                await recordWork("/api/inventory/movements", { cookie: tenant.cookie, data });
                tenant.receipts++;
                await recordWork("/api/inventory/movements", { cookie: tenant.cookie, data, status: 409 });
                duplicates++;
                await recordWork("/api/operations/maintenance/scheduler", { cookie: tenant.cookie, data: {} });
                const work = { assetId: tenant.assetId, title: "Endurance controlled work",
                  controlledWorkflow: true, idempotencyKey: "endurance-controlled-" + phase + "-" + index + "-" + step };
                const created = await recordWork("/api/operations/maintenance/work-orders", { cookie: tenant.cookie, data: work, status: 201 });
                const duplicate = await recordWork("/api/operations/maintenance/work-orders", { cookie: tenant.cookie, data: work, status: 201 });
                assert.equal(duplicate.body.id,created.body.id);
                tenant.workRequests++;
                duplicates++;
                const note = { action: "activity", kind: "note", summary: "Endurance synthetic account activity" };
                await recordWork("/api/customers/" + tenant.customerId, { cookie: tenant.cookie, method: "PATCH", data: note });
                tenant.crmActivities++;
                const report = await recordWork("/api/operations/analytics/questions", { cookie: tenant.cookie,
                  data: { question: "Show field service work orders by status" } });
                assert.deepEqual(report.body.counts, [{ category: "open", count: "1" }]);
                tenant.reports++;
                await recordWork("/api/inventory", { status: 401 });
                denials++;
                await recordWork("/api/auth/organization", { cookie: tenant.cookie,
                  data: { organizationId: tenants[1 - index].id }, status: 403 });
                denials++;
                await recordWork("/api/customers/" + tenants[1 - index].customerId, { cookie: tenant.cookie, status: 404 });
                denials++;
                await recordWork("/api/customers/" + tenants[1 - index].customerId, {
                  cookie: tenant.cookie, method: "PATCH", data: note, status: 404,
                });
                denials++;
              }
              const path = step % (reads.length + 1) === reads.length ? "/api/customers/" + tenant.customerId : reads[step % (reads.length + 1)];
              const result = await recordWork(path, { cookie: tenant.cookie });
              if (path.startsWith("/api/customers/")) assert.equal(result.body.customer.company_name, tenant.location);
              if (path === "/api/customers") {
                const accounts = result.body.customers.filter((value: { code: string }) => value.code === "ENDURANCE-CUSTOMER");
                assert.deepEqual(accounts.map((account: { id: string }) => account.id), [tenant.customerId]);
              }
              if (path === "/api/auth/organization") await verifyScope(tenant, result);
              if (path === "/api/operations/projects") {
                const matches = result.body.records.filter((item: { code: string }) => item.code === "ENDURANCE-PROJECT");
                assert.deepEqual(matches.map((item: { name: string }) => item.name), [tenant.location]);
              }
              if (path === "/api/inventory") {
                const matches = result.body.items.filter((item: { sku: string }) => item.sku === sku);
                assert.equal(matches.length, 1);
                assert.equal(matches[0].location, tenant.location);
              }
            }
          } catch (error) { failure ??= error; }
        }));
      } finally {
        clearInterval(timer);
        await sampleInFlight;
        measuredMs += performance.now() - started;
        activeSince = 0;
      }
      if (failure) throw failure;
      await profile();
      if (phase === 0) {
        const restart = performance.now();
        await stop();
        await start();
        for (const tenant of tenants) await verifyScope(tenant, await request("/api/auth/organization", { cookie: tenant.cookie }));
        record("recovery", { restartMs: performance.now() - restart, retainedSyntheticSessions: 2 });
      }
    }
    const reconciled = await database.query(
      `SELECT s.organization_id, s.on_hand::text
         FROM inventory_stock s JOIN inventory_items i ON i.id=s.item_id WHERE i.sku=$1
         ORDER BY s.organization_id`, [sku],
    );
    const expected = tenants.map(tenant => ({ organization_id: tenant.id, on_hand: tenant.receipts }));
    assert.deepEqual(reconciled.rows.map(row => ({ ...row, on_hand: Number(row.on_hand) })),
      expected.sort((a, b) => a.organization_id.localeCompare(b.organization_id)));
    const movements = await database.query(
      "SELECT organization_id,count(*)::int AS receipts FROM inventory_movements WHERE idempotency_key LIKE 'endurance-%' GROUP BY organization_id ORDER BY organization_id",
    );
    assert.deepEqual(movements.rows, expected.map(row => ({ organization_id: row.organization_id, receipts: row.on_hand })));
    const scheduled = await database.query(
      "SELECT organization_id, count(*)::int AS jobs FROM maintenance_work_orders WHERE plan_id=ANY($1::uuid[]) GROUP BY organization_id ORDER BY organization_id",
      [tenants.map(tenant => tenant.planId)],
    );
    assert.deepEqual(scheduled.rows, expected.map(row => ({ organization_id: row.organization_id, jobs: 1 })));
    const controlled = await database.query(
      "SELECT organization_id,count(*)::int AS work_requests FROM maintenance_work_orders WHERE intake_key LIKE 'endurance-controlled-%' GROUP BY organization_id ORDER BY organization_id",
    );
    assert.deepEqual(controlled.rows, tenants.map(tenant => ({ organization_id: tenant.id, work_requests: tenant.workRequests }))
      .sort((a,b) => a.organization_id.localeCompare(b.organization_id)));
    const crm = await database.query(
      `SELECT organization_id,customer_id,count(*)::int AS activities FROM customer_activities
       WHERE customer_id=ANY($1::uuid[]) GROUP BY organization_id,customer_id ORDER BY organization_id`,
      [tenants.map(tenant => tenant.customerId)],
    );
    assert.deepEqual(crm.rows, tenants.map(tenant => ({
      organization_id: tenant.id, customer_id: tenant.customerId, activities: tenant.crmActivities,
    })).sort((a,b) => a.organization_id.localeCompare(b.organization_id)));
    const reports = await database.query(
      `SELECT organization_id,count(*)::int AS reports FROM audit_events
       WHERE organization_id=ANY($1::uuid[]) AND action='operations.report_question_viewed' AND details->>'report'='service-status'
       GROUP BY organization_id ORDER BY organization_id`, [tenants.map(tenant => tenant.id)],
    );
    assert.deepEqual(reports.rows, tenants.map(tenant => ({
      organization_id: tenant.id, reports: tenant.reports,
    })).sort((a,b) => a.organization_id.localeCompare(b.organization_id)));
    const poolConfigurations = readFileSync(join(evidenceDirectory, "pool.jsonl"), "utf8").trim().split("\n")
      .map(line => JSON.parse(line) as { pid: number; configuredPoolSize?: number })
      .filter(record => record.configuredPoolSize !== undefined);
    assert.equal(new Set(poolConfigurations.map(record => record.pid)).size, replicas * 2,
      "Every application process before and after restart must report its live connection limit.");
    assert.ok(poolConfigurations.every(record => record.configuredPoolSize === poolPerReplica),
      "Application connection limits must match the declared capacity workload.");
    record("reconciliation", { tenants: expected, scheduled: scheduled.rows, controlled: controlled.rows, crm: crm.rows,
      reports: reports.rows, passed: true });
    assert.ok(measuredByReplica.every(count => count > 0), "Every replica must serve measured requests.");
    assert.ok(measuredMs >= seconds * 1000);
  } catch (error) {
    failure ??= error;
    throw error;
  } finally {
    const percentile = (samples: Uint32Array, count: number, p: number) => {
      let cumulative = 0;
      const target = Math.ceil(count * p);
      for (let ms = 0; ms < samples.length; ms++) {
        cumulative += samples[ms];
        if (target > 0 && cumulative >= target) return ms;
      }
      return null;
    };
    record("summary", { measuredMs, requests, measuredByReplica, denials, duplicates, throughput: measuredMs ? requests / (measuredMs / 1000) : null,
      p50Ms: percentile(bins,requests,.50), p95Ms: percentile(bins,requests,.95), p99Ms: percentile(bins,requests,.99), unexpectedErrors: failure ? 1 : 0,
      completed: !failure && measuredMs >= seconds * 1000 });
    for (const [route,samples] of routeSamples) {
      record("routes", { route, requests: samples.count, p50Ms: percentile(samples.bins,samples.count,.50),
        p95Ms: percentile(samples.bins,samples.count,.95), p99Ms: percentile(samples.bins,samples.count,.99) });
    }
    await stop();
  }
}
