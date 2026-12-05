import { describe, expect, it } from "vitest";
import { telemetryFreshness, validateTelemetryReading, type Tag } from "../src/server/phase4/telemetry";
import { connectionStatus, telemetryTrend } from "../src/lib/telemetry-display";
import { parseTimestamp } from "../src/server/phase4/shared";

const now = new Date("2026-02-01T12:00:00.000Z");
const temperature: Tag = {
  id: "00000000-0000-4000-8000-000000000001",
  tag_name: "temperature_c",
  data_type: "number",
  semantic_type: "metric",
  minimum: "-50",
  maximum: "250",
};

function reading(value: unknown, observedAt = now) {
  return {
    tagName: temperature.tag_name,
    value,
    observedAt,
    quality: "good" as const,
    idempotencyKey: "simulated-reading-123",
  };
}

describe("read-only telemetry validation", () => {
  it("preserves out-of-range values as bad-quality samples rather than treating them as current numeric values", () => {
    expect(validateTelemetryReading(temperature,reading(999),now)).toMatchObject({
      value: "999",
      numericValue: null,
      quality: "bad",
    });
  });

  it("rejects malformed numbers and timestamps beyond the allowed clock-drift window", () => {
    expect(() => validateTelemetryReading(temperature,reading("not-a-number"),now)).toThrow(/finite number/i);
    expect(() => validateTelemetryReading(temperature,reading(25,new Date(now.getTime()+30_001)),now))
      .toThrow(/more than 30 seconds in the future/i);
    expect(() => validateTelemetryReading(temperature,reading(25,new Date(now.getTime()-31*86_400_000)),now))
      .toThrow(/raw-ingest retention window/i);
  });

  it("distinguishes fresh, stale, and missing observations at the configured threshold", () => {
    expect(telemetryFreshness(new Date(now.getTime()-90_000),now)).toBe("fresh");
    expect(telemetryFreshness(new Date(now.getTime()-90_001),now)).toBe("stale");
    expect(telemetryFreshness(null,now)).toBe("missing");
  });

  it("shows a recent gateway fault even when the last successful communication is old", () => {
    const lastGood = new Date(now.getTime() - 181_000);
    expect(connectionStatus("faulted", lastGood, now, new Date(now.getTime() - 180_000))).toBe("faulted");
    expect(connectionStatus("faulted", lastGood, now, new Date(now.getTime() - 180_001))).toBe("disconnected");
    expect(connectionStatus("connected", lastGood, now, now)).toBe("disconnected");
    expect(connectionStatus("connected", now, now, now)).toBe("connected");
  });

  it("plots good ordered measurements at their actual time offsets", () => {
    const sample = (seconds: number, numericValue: string, quality = "good", orderingState = "ordered") => ({
      timestamp: new Date(now.getTime() + seconds * 1000).toISOString(), numericValue, quality, orderingState,
    });
    expect(telemetryTrend([
      sample(50, "25"), sample(0, "15"), sample(10, "20"), sample(20, "999", "bad"),
      sample(30, "100", "uncertain"), sample(40, "90", "good", "out_of_order"),
    ])).toEqual({ eligibleSamples: 3, coordinates: "10,110 66,65 290,20" });
    expect(telemetryTrend([sample(0, "1"), sample(0, "2")]).coordinates).toBe("");
  });

  it("requires an explicit timezone and rejects normalized invalid calendar dates", () => {
    expect(parseTimestamp("2026-02-01T12:00:00-05:00","startedAt").toISOString())
      .toBe("2026-02-01T17:00:00.000Z");
    expect(() => parseTimestamp("2026-02-01T12:00:00","startedAt")).toThrow(/ISO 8601 timestamp/i);
    expect(() => parseTimestamp("2026-02-30T12:00:00Z","startedAt")).toThrow(/ISO 8601 timestamp/i);
  });
});
