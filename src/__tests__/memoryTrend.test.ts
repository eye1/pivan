import { describe, expect, it } from "vitest";
import {
  MEMORY_TREND_CONSTANTS,
  classifyMemoryTrend,
  emptyMemoryTrendState,
  formatMemoryKb,
  recordMemoryObservation,
  type MemoryTrendState,
} from "../lib/memoryTrend";

function footprintSeries(valuesMb: number[], intervalMs = 30_000): MemoryTrendState {
  return valuesMb.reduce(
    (state, valueMb, index) =>
      recordMemoryObservation(state, {
        metric: "footprint",
        valueKb: valueMb * 1024,
        observedAtMs: 100_000 + index * intervalMs,
        sourceAgeMs: 0,
      }),
    emptyMemoryTrendState(),
  );
}

describe("memory trend", () => {
  it("formats compact megabyte and gigabyte values", () => {
    expect(formatMemoryKb(null)).toBe("—");
    expect(formatMemoryKb(Number.NaN)).toBe("—");
    expect(formatMemoryKb(387 * 1024)).toBe("387M");
    expect(formatMemoryKb(1.25 * 1024 * 1024)).toBe("1.3G");
    expect(formatMemoryKb(12 * 1024 * 1024)).toBe("12G");
  });

  it("keeps stable plateaus and isolated spikes neutral", () => {
    expect(classifyMemoryTrend(footprintSeries([500, 502, 499, 501, 500, 501])).level).toBe(
      "neutral",
    );
    expect(classifyMemoryTrend(footprintSeries([500, 500, 780, 501, 500, 502])).level).toBe(
      "neutral",
    );
    expect(classifyMemoryTrend(footprintSeries([500, 500, 500, 780])).level).toBe("neutral");
  });

  it("classifies sustained material growth conservatively", () => {
    const amber = classifyMemoryTrend(footprintSeries([500, 540, 580, 620]));
    expect(amber).toMatchObject({
      level: "amber",
      baselineKb: 500 * 1024,
      currentKb: 620 * 1024,
      deltaKb: 120 * 1024,
      evidenceCount: 4,
      windowMs: 90_000,
    });

    const red = classifyMemoryTrend(footprintSeries([500, 570, 640, 710, 780, 850]));
    expect(red.level).toBe("red");
    expect(red.deltaKb).toBe(350 * 1024);
    expect(red.windowMs).toBe(150_000);
  });

  it("retains plateau, growth and six-minute history at minute-spaced cadence", () => {
    expect(
      classifyMemoryTrend(footprintSeries([500, 500, 500, 500, 500, 500], 60_000)),
    ).toMatchObject({
      level: "neutral",
      evidenceCount: 6,
      windowMs: 300_000,
    });
    expect(classifyMemoryTrend(footprintSeries([500, 540, 580, 620], 60_000))).toMatchObject({
      level: "amber",
      evidenceCount: 4,
      windowMs: 180_000,
    });
    expect(
      classifyMemoryTrend(footprintSeries([500, 570, 640, 710, 780, 850], 60_000)),
    ).toMatchObject({
      level: "red",
      evidenceCount: 6,
      windowMs: 300_000,
    });
    const state = footprintSeries(
      Array.from({ length: 10 }, () => 500),
      60_000,
    );
    expect(state.samples).toHaveLength(7);
    expect(classifyMemoryTrend(state)).toMatchObject({ level: "neutral", windowMs: 360_000 });
  });

  it("honors sample, window, absolute-growth, ratio, and step boundaries", () => {
    expect(classifyMemoryTrend(footprintSeries([500, 540, 580])).level).toBe("neutral");
    expect(classifyMemoryTrend(footprintSeries([500, 540, 580, 620], 20_000)).level).toBe(
      "neutral",
    );
    expect(classifyMemoryTrend(footprintSeries([1_000, 1_030, 1_060, 1_096])).level).toBe(
      "neutral",
    );
    expect(classifyMemoryTrend(footprintSeries([200, 232, 264, 296])).level).toBe("amber");
    expect(classifyMemoryTrend(footprintSeries([500, 570, 640, 710, 780, 756])).level).toBe(
      "neutral",
    );
  });

  it("deduplicates cache hits by collection time while retaining equal fresh plateau samples", () => {
    let state = recordMemoryObservation(emptyMemoryTrendState(), {
      metric: "footprint",
      valueKb: 500 * 1024,
      observedAtMs: 100_000,
      sourceAgeMs: 0,
    });
    state = recordMemoryObservation(state, {
      metric: "footprint",
      valueKb: 500 * 1024,
      observedAtMs: 105_000,
      sourceAgeMs: 5_000,
    });
    expect(state.samples).toHaveLength(1);

    state = recordMemoryObservation(state, {
      metric: "footprint",
      valueKb: 500 * 1024,
      observedAtMs: 130_000,
      sourceAgeMs: 0,
    });
    expect(state.samples).toHaveLength(2);
  });

  it("bounds and prunes history for long-running sessions", () => {
    const values = Array.from({ length: 20 }, (_, index) => 500 + index * 2);
    const state = footprintSeries(values);
    expect(state.samples).toHaveLength(MEMORY_TREND_CONSTANTS.maxSamples);
    expect(
      (state.samples[state.samples.length - 1]?.collectedAtMs ?? 0) -
        (state.samples[0]?.collectedAtMs ?? 0),
    ).toBeLessThanOrEqual(MEMORY_TREND_CONSTANTS.historyWindowMs);
  });

  it("resets on unavailable observations and re-baselines when footprint returns", () => {
    let state = footprintSeries([500, 540, 580, 620]);
    expect(classifyMemoryTrend(state).level).toBe("amber");

    state = recordMemoryObservation(state, {
      metric: "unavailable",
      valueKb: 900 * 1024,
      observedAtMs: 250_000,
      sourceAgeMs: null,
    });
    expect(state).toEqual({ metric: "unavailable", samples: [] });
    expect(classifyMemoryTrend(state).evidenceCount).toBe(0);

    state = recordMemoryObservation(state, {
      metric: "footprint",
      valueKb: 700 * 1024,
      observedAtMs: 280_000,
      sourceAgeMs: 0,
    });
    expect(state.samples).toHaveLength(1);
    expect(classifyMemoryTrend(state)).toMatchObject({
      level: "neutral",
      baselineKb: 700 * 1024,
      deltaKb: 0,
    });
  });
});
