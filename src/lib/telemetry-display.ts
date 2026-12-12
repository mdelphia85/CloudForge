export const STALE_AFTER_SECONDS = 90;
export const DISCONNECTED_AFTER_SECONDS = 180;

export function telemetryFreshness(
  observedAt: Date | string | null,
  now: Date,
  staleAfterSeconds = STALE_AFTER_SECONDS,
): "fresh" | "stale" | "missing" {
  if (!observedAt) return "missing";
  const timestamp = new Date(observedAt).getTime();
  if (!Number.isFinite(timestamp)) return "missing";
  return now.getTime() - timestamp <= staleAfterSeconds * 1000 ? "fresh" : "stale";
}

export function connectionStatus(
  state: string | null,
  lastSeenAt: Date | string | null,
  now: Date,
  lastStatusAt: Date | string | null,
  disconnectedAfterSeconds = DISCONNECTED_AFTER_SECONDS,
): "connected" | "disconnected" | "faulted" {
  if (state === "faulted" && lastStatusAt &&
      now.getTime() - new Date(lastStatusAt).getTime() <= disconnectedAfterSeconds * 1000) return "faulted";
  if (state === "connected" && lastSeenAt &&
      now.getTime() - new Date(lastSeenAt).getTime() <= disconnectedAfterSeconds * 1000) return "connected";
  return "disconnected";
}

type TrendSample = { timestamp: string; numericValue?: string | null; quality?: string | null; orderingState?: string };

export function telemetryTrend(samples: TrendSample[]) {
  const points = samples.filter(sample => sample.quality === "good" && sample.orderingState === "ordered" &&
      sample.numericValue !== null && sample.numericValue !== undefined && sample.numericValue.trim() !== "")
    .map(sample => ({ time: Date.parse(sample.timestamp), value: Number(sample.numericValue) }))
    .filter(point => Number.isFinite(point.time) && Number.isFinite(point.value))
    .sort((a, b) => a.time - b.time);
  const first = points.at(0);
  const last = points.at(-1);
  if (!first || !last || first.time === last.time) return { coordinates: "", eligibleSamples: points.length };
  const values = points.map(point => point.value);
  const minimum = Math.min(...values);
  const span = Math.max(...values) - minimum;
  const coordinates = points.map(point => {
    const x = 10 + 280 * (point.time - first.time) / (last.time - first.time);
    const y = span ? 110 - 90 * (point.value - minimum) / span : 65;
    return `${x},${y}`;
  }).join(" ");
  return { coordinates, eligibleSamples: points.length };
}
