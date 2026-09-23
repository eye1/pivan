import { describe, expect, it } from "vitest";
import { memorySparklinePoints } from "../features/preferences/domain/memorySparkline";

const sample = (mb: number, seconds: number) => ({
  valueKb: mb * 1024,
  collectedAtMs: seconds * 1000,
});

describe("memorySparklinePoints", () => {
  it("leaves absent history empty and renders a single observation at the right midpoint", () => {
    expect(memorySparklinePoints([])).toEqual([]);
    expect(memorySparklinePoints([sample(500, 0)])).toEqual([{ x: 40, y: 10 }]);
  });

  it("keeps flat samples level and spaces irregular collections by time", () => {
    expect(memorySparklinePoints([sample(500, 0), sample(500, 10), sample(500, 40)])).toEqual([
      { x: 2, y: 10 },
      { x: 11.5, y: 10 },
      { x: 40, y: 10 },
    ]);
  });

  it("does not exaggerate tiny movement at either M or G scale", () => {
    for (const baseline of [100, 500, 16 * 1024]) {
      const points = memorySparklinePoints([sample(baseline, 0), sample(baseline + 1, 30)]);
      expect(Math.abs(points[1].y - points[0].y)).toBeLessThan(0.5);
    }
  });

  it("shows growth and recovery inside the padded viewport without mutating samples", () => {
    const samples = [sample(500, 0), sample(850, 30), sample(500, 60)];
    const before = structuredClone(samples);
    expect(memorySparklinePoints(samples)).toEqual([
      { x: 2, y: 17 },
      { x: 21, y: 3 },
      { x: 40, y: 17 },
    ]);
    expect(samples).toEqual(before);
  });

  it("keeps invalid values out and handles degenerate timestamps without NaN geometry", () => {
    expect(
      memorySparklinePoints([sample(NaN, 0), sample(Infinity, 0), sample(0, 0), sample(500, NaN)]),
    ).toEqual([]);
    const points = memorySparklinePoints([sample(500, 0), sample(600, 0)]);
    expect(points).toEqual([
      { x: 40, y: 17 },
      { x: 40, y: 3 },
    ]);
    expect(points.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
  });
});
