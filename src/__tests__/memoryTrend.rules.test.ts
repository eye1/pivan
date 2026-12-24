import { describe, expect, it } from "vitest";
import {
  MEMORY_TREND_CONSTANTS,
  emptyMemoryTrendState,
  formatMemoryKb,
  recordMemoryObservation,
  pruneMemoryHistory,
  type MemoryTrendState,
} from "../shared/diagnostics/memoryTrend";

function footprintSeries(valuesMb: number[], intervalMs = 30_000): MemoryTrendState {
  return valuesMb.reduce(
    (state, valueMb, index) =>
      recordMemoryObservation(state, {
        metric: "footprint",
        valueKb: valueMb * 1024,
        backendKb: 0,
        frontendKb: valueMb * 1024,
        observedAtMs: 100_000 + index * intervalMs,
        sourceAgeMs: 0,
      }),
    emptyMemoryTrendState(),
  );
}

describe("memory trend", () => {
  it("retains measured pairs including zero and ignores malformed pairs", () => {
    const base = recordMemoryObservation(emptyMemoryTrendState(), {
      metric: "footprint",
      valueKb: 100,
      backendKb: 0,
      frontendKb: 100,
      observedAtMs: 100_000,
      sourceAgeMs: 0,
    });
    expect(base.samples[0]).toMatchObject({ backendKb: 0, frontendKb: 100 });
    for (const pair of [
      { backendKb: 10 },
      { backendKb: 10, frontendKb: 80 },
      { backendKb: -1, frontendKb: 101 },
    ]) {
      const result = recordMemoryObservation(base, {
        metric: "footprint",
        valueKb: 100,
        ...pair,
        observedAtMs: 160_000,
        sourceAgeMs: 0,
      });
      expect(result.samples).toEqual(base.samples);
    }
  });
  it("formats compact megabyte and gigabyte values", () => {
    expect(formatMemoryKb(null)).toBe("—");
    expect(formatMemoryKb(Number.NaN)).toBe("—");
    expect(formatMemoryKb(387 * 1024)).toBe("387M");
    expect(formatMemoryKb(1.25 * 1024 * 1024)).toBe("1.3G");
    expect(formatMemoryKb(12 * 1024 * 1024)).toBe("12G");
  });

  it.each([
    [500, 500, 500, 500, 500, 500],
    [500, 570, 640, 710, 780, 850],
  ])("retains fresh minute-spaced history (%j)", (...values) => {
    const state = footprintSeries(values, 60_000);
    expect(state.samples).toEqual(
      values.map((value, index) => ({
        valueKb: value * 1024,
        backendKb: 0,
        frontendKb: value * 1024,
        collectedAtMs: 100_000 + index * 60_000,
      })),
    );
  });

  it("retains six hours including both boundaries at minute-spaced cadence", () => {
    const state = footprintSeries(
      Array.from({ length: 500 }, () => 500),
      60_000,
    );
    expect(MEMORY_TREND_CONSTANTS.historyWindowMs).toBe(21_600_000);
    expect(MEMORY_TREND_CONSTANTS.maxSamples).toBe(361);
    expect(state.samples).toHaveLength(361);
    const now = state.samples[state.samples.length - 1].collectedAtMs;
    expect(now - state.samples[0].collectedAtMs).toBe(21_600_000);
    expect(pruneMemoryHistory(state, now)).toBe(state);
    expect(pruneMemoryHistory(state, now + 1).samples).toHaveLength(360);
    expect(
      pruneMemoryHistory(state, now + MEMORY_TREND_CONSTANTS.historyWindowMs + 1).samples,
    ).toEqual([]);
  });

  it("prunes relative to observation time even on an expired cache replay", () => {
    const state = footprintSeries([500]);
    const now = 100_000 + MEMORY_TREND_CONSTANTS.historyWindowMs + 1;
    expect(
      recordMemoryObservation(state, {
        metric: "footprint",
        valueKb: 500 * 1024,
        backendKb: 0,
        frontendKb: 500 * 1024,
        observedAtMs: now,
        sourceAgeMs: now - 100_000,
      }).samples,
    ).toEqual([]);
    expect(
      recordMemoryObservation(emptyMemoryTrendState(), {
        metric: "footprint",
        valueKb: 500 * 1024,
        backendKb: 0,
        frontendKb: 500 * 1024,
        observedAtMs: now,
        sourceAgeMs: now - 100_000,
      }).samples,
    ).toEqual([]);
  });

  it("deduplicates cache hits by collection time while retaining equal fresh plateau samples", () => {
    let state = recordMemoryObservation(emptyMemoryTrendState(), {
      metric: "footprint",
      valueKb: 500 * 1024,
      backendKb: 0,
      frontendKb: 500 * 1024,
      observedAtMs: 100_000,
      sourceAgeMs: 0,
    });
    state = recordMemoryObservation(state, {
      metric: "footprint",
      valueKb: 500 * 1024,
      backendKb: 0,
      frontendKb: 500 * 1024,
      observedAtMs: 105_000,
      sourceAgeMs: 5_000,
    });
    expect(state.samples).toHaveLength(1);

    state = recordMemoryObservation(state, {
      metric: "footprint",
      valueKb: 500 * 1024,
      backendKb: 0,
      frontendKb: 500 * 1024,
      observedAtMs: 130_000,
      sourceAgeMs: 0,
    });
    expect(state.samples).toHaveLength(2);
  });

  it("bounds and prunes history for long-running sessions", () => {
    const values = Array.from({ length: 2000 }, (_, index) => 500 + index * 2);
    const state = footprintSeries(values);
    expect(state.samples).toHaveLength(361);
    expect(state.samples[0].valueKb).toBe(values[values.length - 361] * 1024);
    expect(state.samples[state.samples.length - 1].valueKb).toBe(values[values.length - 1] * 1024);
    expect(
      (state.samples[state.samples.length - 1]?.collectedAtMs ?? 0) -
        (state.samples[0]?.collectedAtMs ?? 0),
    ).toBeLessThanOrEqual(MEMORY_TREND_CONSTANTS.historyWindowMs);
  });

  it("resets on unavailable observations and re-baselines when footprint returns", () => {
    let state = footprintSeries([500, 540, 580, 620]);
    expect(state.samples).toHaveLength(4);

    state = recordMemoryObservation(state, {
      metric: "unavailable",
      valueKb: 900 * 1024,
      observedAtMs: 250_000,
      sourceAgeMs: null,
    });
    expect(state).toEqual({ metric: "unavailable", samples: [] });

    state = recordMemoryObservation(state, {
      metric: "footprint",
      valueKb: 700 * 1024,
      backendKb: 0,
      frontendKb: 700 * 1024,
      observedAtMs: 280_000,
      sourceAgeMs: 0,
    });
    expect(state.samples).toEqual([
      { valueKb: 700 * 1024, backendKb: 0, frontendKb: 700 * 1024, collectedAtMs: 280_000 },
    ]);
  });
});
