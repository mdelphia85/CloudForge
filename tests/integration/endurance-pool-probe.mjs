// Loaded only into the disposable standalone process.
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";

const standalone = createRequire(join(process.cwd(), ".next/standalone/server.js"));
const { Pool } = standalone("pg");
const originalConnect = Pool.prototype.connect;
const delay = monitorEventLoopDelay({ resolution: 20 });
const pools = new Set();
const bins = new Uint32Array(10_001);
let samples = 0;
let peakWaiters = 0;
delay.enable();

Pool.prototype.connect = function connectWithQualificationTiming(...args) {
  if (!pools.has(this)) {
    pools.add(this);
    appendFileSync(process.env.CLOUDFORGE_ENDURANCE_POOL_METRICS, JSON.stringify({
      at: new Date().toISOString(), pid: process.pid, configuredPoolSize: this.options.max,
    }) + "\n");
  }
  const began = performance.now();
  const record = () => {
    bins[Math.min(bins.length - 1, Math.ceil(performance.now() - began))]++;
    samples++;
  };
  if (typeof args[0] === "function") {
    const callback = args[0];
    return originalConnect.call(this, (...values) => { record(); callback(...values); });
  }
  return originalConnect.apply(this, args).finally(record);
};

setInterval(() => {
  for (const pool of pools) peakWaiters = Math.max(peakWaiters, pool.waitingCount);
}, 50).unref();

setInterval(() => {
  let total = 0;
  const cutoff = Math.ceil(samples * 0.95);
  const acquisitionP95Ms = cutoff ? bins.findIndex(count => (total += count) >= cutoff) : null;
  appendFileSync(process.env.CLOUDFORGE_ENDURANCE_POOL_METRICS, JSON.stringify({
    at: new Date().toISOString(), pid: process.pid, acquisitions: samples, acquisitionP95Ms,
    eventLoopP95Ms: delay.percentile(95) / 1e6, peakWaiters,
  }) + "\n");
  bins.fill(0);
  samples = 0;
  peakWaiters = 0;
  delay.reset();
}, 5000).unref();
