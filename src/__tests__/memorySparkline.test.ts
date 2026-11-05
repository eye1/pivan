import { describe, expect, it } from "vitest";
import { memoryHistoryChart } from "../features/preferences/domain/memorySparkline";

const sample = (mb: number, seconds: number) => ({
  valueKb: mb * 1024,
  collectedAtMs: seconds * 1000,
});

describe("memoryHistoryChart", () => {
  it("handles empty, invalid, expired and future history without geometry", () => {
    expect(memoryHistoryChart([], 0)).toBeNull();
    expect(
      memoryHistoryChart(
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
    expect(memoryHistoryChart([sample(500, 0)], 21_600_001)).toBeNull();
    expect(memoryHistoryChart([sample(500, 0)], NaN)).toBeNull();
  });

  it("labels six hours on the same scale as irregular points, leaving honest space after old samples", () => {
    const chart = memoryHistoryChart(
      [sample(500, 0), sample(500, 5_400), sample(500, 21_540)],
      21_600_000,
    )!;
    expect(chart.xTicks.map(({ label }) => label)).toEqual(["6h ago", "3h ago", "now"]);
    const width = chart.plot.right - chart.plot.left;
    expect(chart.points[0].x).toBe(chart.plot.left);
    expect(chart.points[1].x).toBe(chart.plot.left + width / 4);
    expect(chart.points[2].x).toBeCloseTo(chart.plot.right - width / 360);
    expect(chart.points.every(({ y }) => y === chart.points[0].y)).toBe(true);
  });

  it("uses a short startup domain; only an actually current sample sits at now", () => {
    const current = memoryHistoryChart([sample(500, 0)], 0)!;
    expect(current.xTicks.map(({ label }) => label)).toEqual(["1m ago", "30s ago", "now"]);
    expect(current.points[0].x).toBe(current.plot.right);
    const older = memoryHistoryChart([sample(500, 0)], 30_000)!;
    expect(older.points[0].x).toBe((older.plot.left + older.plot.right) / 2);
  });

  it.each([1, 100, 500, 1023, 1024, 16 * 1024])(
    "keeps %s MB tiny movements quiet and maps labelled endpoints to the plot",
    (baseline) => {
      const chart = memoryHistoryChart([sample(baseline, 0), sample(baseline + 1, 30)], 30_000)!;
      expect(Math.abs(chart.points[1].y - chart.points[0].y)).toBeLessThan(3);
      const [low, high] = chart.yTicks;
      expect(low.valueKb).toBeGreaterThanOrEqual(0);
      expect(low.y).toBe(chart.plot.bottom);
      expect(high.y).toBe(chart.plot.top);
      expect(high.label).toMatch(baseline >= 1023 ? / GB$/ : / MB$/);
      for (const [index, mb] of [baseline, baseline + 1].entries()) {
        const fraction = (mb * 1024 - low.valueKb) / (high.valueKb - low.valueKb);
        expect(chart.points[index].y).toBeCloseTo(
          chart.plot.bottom - fraction * (chart.plot.bottom - chart.plot.top),
        );
      }
      for (const tick of chart.yTicks) {
        const kb = parseFloat(tick.label) * (tick.label.endsWith("GB") ? 1024 * 1024 : 1024);
        const tolerance = tick.label.endsWith("GB") ? 0.005 * 1024 * 1024 : 0.05 * 1024;
        expect(Math.abs(kb - tick.valueKb)).toBeLessThanOrEqual(tolerance + 1);
      }
    },
  );

  it("rounds both GB endpoints without changing the exact scale or geometry", () => {
    const chart = memoryHistoryChart([sample(850, 0), sample(1150, 60)], 60_000)!;
    expect(chart.yTicks.map(({ valueKb }) => valueKb)).toEqual([800 * 1024, 1200 * 1024]);
    expect(chart.yTicks.map(({ label }) => label)).toEqual(["0.78 GB", "1.17 GB"]);
    expect(chart.points.map(({ y }) => y)).toEqual([89, 23]);
  });

  it("trims zeroes and retains MB and GB threshold conventions", () => {
    expect(memoryHistoryChart([sample(1, 0)], 0)!.yTicks[0].label).toBe("0 MB");
    const chart = memoryHistoryChart([sample(1024, 0)], 0)!;
    expect(chart.yTicks.map(({ valueKb }) => valueKb)).toEqual([900 * 1024, 1100 * 1024]);
    expect(chart.yTicks.map(({ label }) => label)).toEqual(["0.88 GB", "1.07 GB"]);
    const large = memoryHistoryChart([sample(16 * 1024, 0)], 0)!;
    expect(large.yTicks.every(({ label }) => /^\d+(?:\.\d{1,2})? GB$/.test(label))).toBe(true);
  });

  it("positions reloads at their actual times including boundaries, never at the next sample", () => {
    const reloads = [
      { sequence: 1, atMs: 0 },
      { sequence: 2, atMs: 15_000 },
      { sequence: 3, atMs: 45_000 },
      { sequence: 4, atMs: 60_000 },
      { sequence: 5, atMs: 60_001 },
      { sequence: 6, atMs: -1 },
    ];
    const chart = memoryHistoryChart([sample(500, 30), sample(600, 60)], 60_000, reloads)!;
    const width = chart.plot.right - chart.plot.left;
    expect(chart.reloads.map(({ x }) => x)).toEqual([
      chart.plot.left,
      chart.plot.left + width / 4,
      chart.plot.left + (width * 3) / 4,
      chart.plot.right,
    ]);
    expect(memoryHistoryChart([], 60_000, reloads)).toBeNull();
    expect(memoryHistoryChart([sample(500, 21_600)], 21_600_000, reloads)!.reloads[0].atMs).toBe(0);
    expect(
      memoryHistoryChart([sample(500, 21_600)], 21_600_001, reloads)!.reloads.some(
        ({ atMs }) => atMs === 0,
      ),
    ).toBe(false);
    expect(
      memoryHistoryChart(
        [sample(500, 60)],
        60_000,
        Array.from({ length: 2100 }, (_, index) => ({ sequence: index + 1, atMs: 50_000 })),
      )!.reloads,
    ).toHaveLength(2048);
  });

  it("sorts without mutation and handles spikes, recovery and duplicate timestamps", () => {
    const samples = [sample(500, 60), sample(850, 30), sample(500, 0), sample(600, 0)];
    const before = structuredClone(samples);
    const chart = memoryHistoryChart(samples, 60_000)!;
    expect(samples).toEqual(before);
    expect(chart.points[0].x).toBe(chart.points[1].x);
    expect(chart.points[2].y).toBeLessThan(chart.points[3].y);
    for (const { x, y } of chart.points) {
      expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      expect(y).toBeGreaterThanOrEqual(chart.plot.top);
      expect(y).toBeLessThanOrEqual(chart.plot.bottom);
    }
  });
});
