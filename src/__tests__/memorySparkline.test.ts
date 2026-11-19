import { describe, expect, it } from "vitest";
import {
  formatMemoryMb,
  memoryHistoryChartModel,
} from "../features/preferences/domain/memorySparkline";

const sample = (mb: number, seconds: number) => ({
  valueKb: mb * 1024,
  collectedAtMs: seconds * 1000,
});

const labels = (model: NonNullable<ReturnType<typeof memoryHistoryChartModel>>) =>
  model.xTicks.map(({ label }) => label);
const intervals = (model: NonNullable<ReturnType<typeof memoryHistoryChartModel>>) =>
  Math.round((model.yMax - model.yMin) / model.yInterval);

describe("memoryHistoryChartModel", () => {
  it("handles empty, invalid, expired and future history without a model", () => {
    expect(memoryHistoryChartModel([], 0)).toBeNull();
    expect(
      memoryHistoryChartModel(
        [
          sample(NaN, 0),
          sample(Infinity, 0),
          sample(0, 0),
          sample(500, NaN),
          sample(500, -1),
          sample(500, 1),
        ],
        0,
      ),
    ).toBeNull();
    expect(memoryHistoryChartModel([sample(500, 0)], 21_600_001)).toBeNull();
    expect(memoryHistoryChartModel([sample(500, 0)], NaN)).toBeNull();
  });

  it("labels six hours on the same scale as irregular points, never fabricating catch-up samples", () => {
    const model = memoryHistoryChartModel(
      [sample(500, 0), sample(500, 5_400), sample(500, 21_540)],
      21_600_000,
    )!;
    expect(labels(model)).toEqual([
      "6h ago",
      "5h ago",
      "4h ago",
      "3h ago",
      "2h ago",
      "1h ago",
      "now",
    ]);
    expect([model.start, model.end]).toEqual([0, 21_600_000]);
    expect(model.points).toEqual([
      [0, 500],
      [5_400_000, 500],
      [21_540_000, 500],
    ]);
    expect(model.latest).toEqual([21_540_000, 500]);
    expect(model.xTicks.map(({ at }) => at)).toEqual([
      0, 3_600_000, 7_200_000, 10_800_000, 14_400_000, 18_000_000, 21_600_000,
    ]);
  });

  it("uses a short startup domain; only an actually current sample sits at now", () => {
    const current = memoryHistoryChartModel([sample(500, 0)], 0)!;
    expect(labels(current)).toEqual([
      "1m ago",
      "50s ago",
      "40s ago",
      "30s ago",
      "20s ago",
      "10s ago",
      "now",
    ]);
    expect(current.latest[0]).toBe(current.end);
    const older = memoryHistoryChartModel([sample(500, 0)], 30_000)!;
    expect(older.latest[0]).toBe(0);
    expect(older.end - older.start).toBe(60_000);
    expect(labels(older).at(-1)).toBe("now");
    const mid = memoryHistoryChartModel([sample(500, 0)], 60_000)!;
    expect(labels(mid)).toEqual([
      "1m ago",
      "50s ago",
      "40s ago",
      "30s ago",
      "20s ago",
      "10s ago",
      "now",
    ]);
  });

  it("keeps label counts between four and seven for any window length", () => {
    for (const minutes of [1, 2, 5, 17, 45, 90, 180, 360]) {
      const now = 360 * 60_000;
      const model = memoryHistoryChartModel([sample(500, now / 1000 - minutes * 60)], now)!;
      const count = model.xTicks.length;
      expect(count).toBeGreaterThanOrEqual(4);
      expect(count).toBeLessThanOrEqual(7);
      expect(model.xTicks.at(-1)).toEqual({ at: now, label: "now" });
    }
  });

  it.each([1, 100, 500, 1023, 1024, 16 * 1024])(
    "keeps %s MB tiny movements quiet with round, data-fitted 3-5 tick bounds",
    (baseline) => {
      const model = memoryHistoryChartModel(
        [sample(baseline, 0), sample(baseline + 1, 30)],
        30_000,
      )!;
      const { yMin, yMax, yInterval } = model;
      expect(yMin).toBeGreaterThanOrEqual(0);
      expect(yMin).toBeLessThanOrEqual(baseline);
      expect(yMax).toBeGreaterThanOrEqual(baseline + 1);
      expect(intervals(model)).toBeGreaterThanOrEqual(2);
      expect(intervals(model)).toBeLessThanOrEqual(4);
      // The series is never pinned to the top edge; only the zero floor can bound it below.
      const fraction = (baseline - yMin) / (yMax - yMin);
      expect(fraction).toBeLessThan(0.8);
      if (yMin > 0) expect(fraction).toBeGreaterThan(0.2);
      const steps = yMin / yInterval;
      expect(steps).toBeCloseTo(Math.round(steps), 6);
      expect(model.unit).toBe(yMax >= 1024 ? "GB" : "MB");
    },
  );

  it("fills most of the plot for a real spread and rounds to GB steps", () => {
    const model = memoryHistoryChartModel([sample(850, 0), sample(1150, 60)], 60_000)!;
    expect(model.unit).toBe("GB");
    expect([model.yMin, model.yMax, model.yInterval]).toEqual([819.2, 1228.8, 102.4]);
    const used = (1150 - 850) / (model.yMax - model.yMin);
    expect(used).toBeGreaterThan(0.7);
    const wide = memoryHistoryChartModel([sample(490, 0), sample(1950, 60)], 60_000)!;
    expect([wide.yMin, wide.yMax, wide.yInterval]).toEqual([0, 2048, 512]);
  });

  it("formats labels with at most two GB decimals or one MB decimal, trimming zeroes", () => {
    expect(formatMemoryMb(0, "MB")).toBe("0 MB");
    expect(formatMemoryMb(12.34, "MB")).toBe("12.3 MB");
    expect(formatMemoryMb(1024, "GB")).toBe("1 GB");
    expect(formatMemoryMb(1239.04, "GB")).toBe("1.21 GB");
    const model = memoryHistoryChartModel([sample(16 * 1024, 0)], 0)!;
    const format = (mb: number) => formatMemoryMb(mb, model.unit);
    const ticks = Array.from(
      { length: intervals(model) + 1 },
      (_, i) => model.yMin + i * model.yInterval,
    );
    expect(ticks.map(format).every((label) => /^\d+(?:\.\d{1,2})? GB$/.test(label))).toBe(true);
    expect(format(model.yMin)).toBe("15 GB");
  });

  it("keeps reloads at their actual times including boundaries and caps them at 2048", () => {
    const reloads = [
      { sequence: 1, atMs: 0 },
      { sequence: 2, atMs: 15_000 },
      { sequence: 3, atMs: 45_000 },
      { sequence: 4, atMs: 60_000 },
      { sequence: 5, atMs: 60_001 },
      { sequence: 6, atMs: -1 },
    ];
    const model = memoryHistoryChartModel([sample(500, 30), sample(600, 60)], 60_000, reloads)!;
    expect(model.reloads.map(({ atMs }) => atMs)).toEqual([0, 15_000, 45_000, 60_000]);
    expect(memoryHistoryChartModel([], 60_000, reloads)).toBeNull();
    expect(
      memoryHistoryChartModel([sample(500, 21_600)], 21_600_000, reloads)!.reloads[0].atMs,
    ).toBe(0);
    expect(
      memoryHistoryChartModel([sample(500, 21_600)], 21_600_001, reloads)!.reloads.some(
        ({ atMs }) => atMs === 0,
      ),
    ).toBe(false);
    expect(
      memoryHistoryChartModel(
        [sample(500, 60)],
        60_000,
        Array.from({ length: 2100 }, (_, index) => ({ sequence: index + 1, atMs: 50_000 })),
      )!.reloads,
    ).toHaveLength(2048);
    const early = memoryHistoryChartModel([sample(500, 3_600)], 3_600_000, [
      { sequence: 1, atMs: 1_800_000 },
    ])!;
    expect(early.start).toBe(1_800_000);
  });

  it("sorts without mutation and handles spikes, recovery and duplicate timestamps", () => {
    const samples = [sample(500, 60), sample(850, 30), sample(500, 0), sample(600, 0)];
    const before = structuredClone(samples);
    const model = memoryHistoryChartModel(samples, 60_000)!;
    expect(samples).toEqual(before);
    expect(model.points.map(([, mb]) => mb)).toEqual([500, 600, 850, 500]);
    expect(model.yMax).toBeGreaterThanOrEqual(850);
    expect(model.yMin).toBeLessThanOrEqual(500);
  });
});
