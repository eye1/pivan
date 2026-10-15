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
    expect(memoryHistoryChart([sample(500, 0)], 86_400_001)).toBeNull();
    expect(memoryHistoryChart([sample(500, 0)], NaN)).toBeNull();
  });

  it("labels 24 hours on the same scale as irregular points, leaving honest space after old samples", () => {
    const chart = memoryHistoryChart(
      [sample(500, 0), sample(500, 21_600), sample(500, 86_340)],
      86_400_000,
    )!;
    expect(chart.xTicks.map(({ label }) => label)).toEqual(["24h ago", "12h ago", "now"]);
    const width = chart.plot.right - chart.plot.left;
    expect(chart.points[0].x).toBe(chart.plot.left);
    expect(chart.points[1].x).toBe(chart.plot.left + width / 4);
    expect(chart.points[2].x).toBeCloseTo(chart.plot.right - width / 1440);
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
        expect(Math.abs(kb - tick.valueKb)).toBeLessThan(0.0005 * 1024 * 1024 + 1);
      }
    },
  );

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
