import "server-only";
import type { PoolClient } from "pg";
import { getPool } from "@/server/db";
import { HttpError } from "@/server/errors";

type ClockSample = { database_now: Date; observed_through: Date };
const clockToleranceMilliseconds = 2_000;
const readClock = "SELECT clock_timestamp() AS database_now,observed_through FROM offline_license_clock WHERE singleton";

declare global {
  var cloudForgeOfflineClockAnchor: { utc: number; monotonic: number } | undefined;
}

function offlineClockEnabled() {
  return process.env.CLOUDFORGE_OFFLINE_LICENSE_CLOCK_REQUIRED === "true";
}

function checkedTime(sample: ClockSample | undefined): Date {
  if (!sample) throw new HttpError(503,"LICENSE_CLOCK_UNAVAILABLE","The offline license clock is unavailable.");
  const current = sample.database_now.getTime();
  const observed = sample.observed_through.getTime();
  const monotonic = performance.now();
  const anchor = globalThis.cloudForgeOfflineClockAnchor;
  const elapsedFloor = anchor ? anchor.utc + monotonic - anchor.monotonic : observed;
  const floor = Math.max(observed,elapsedFloor);
  if (current < floor - clockToleranceMilliseconds) {
    throw new HttpError(503,"LICENSE_CLOCK_ROLLBACK","Correct the database host’s UTC clock before resuming offline licensing.");
  }
  if (!anchor || current > elapsedFloor) globalThis.cloudForgeOfflineClockAnchor = { utc: current, monotonic };
  return new Date(Math.max(current,floor));
}

export async function observeOfflineLicenseClock(): Promise<void> {
  if (!offlineClockEnabled()) return;
  // Commit the observation before a licensing or business transaction can
  // roll back. A later denial must still leave its time available after restart.
  const { rows: [sample] } = await getPool().query<ClockSample>(
    "SELECT * FROM cloudforge_observe_offline_license_clock()",
  );
  checkedTime(sample);
}

export async function licenseDecisionTime(client: PoolClient): Promise<Date> {
  if (!offlineClockEnabled()) return new Date();
  const { rows: [sample] } = await client.query<ClockSample>(readClock);
  return checkedTime(sample);
}

export async function assertOfflineLicenseClockHealthy(): Promise<void> {
  if (!offlineClockEnabled()) return;
  const { rows: [sample] } = await getPool().query<ClockSample>(readClock);
  // A fresh installation can boot before the first signed license is loaded.
  if (sample) checkedTime(sample);
}
