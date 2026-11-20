import { describe, expect, it } from "vitest";
import { memoryHistoryChartModel } from "../features/preferences/domain/memorySparkline";
import {
  buildMemoryHistoryChartOption,
  memoryHistoryAriaLabel,
} from "../features/preferences/ui/memoryHistoryChartOption";

const sample = (mb: number, seconds: number, backendMb?: number) => ({
  valueKb: mb * 1024,
  collectedAtMs: seconds * 1000,
  ...(backendMb === undefined
    ? {}
    : { backendKb: backendMb * 1024, frontendKb: (mb - backendMb) * 1024 }),
});

describe("memory history chart", () => {
  it("returns no series without a model", () => {
    expect(buildMemoryHistoryChartOption(null)).toEqual({ animation: false, series: [] });
  });

  it("stacks measured absolute components and keeps legacy gaps and one total marker", () => {
    const model = memoryHistoryChartModel(
      [sample(500, 0, 100), sample(520, 30), sample(510, 60, 0)],
      60_000,
      [{ sequence: 1, atMs: 30_000 }],
    )!;
    const option = buildMemoryHistoryChartOption(model) as Record<string, any>;
    const [backend, frontend, legacy] = option.series;
    expect(backend.stack).toBe("memory");
    expect(frontend.stack).toBe("memory");
    expect(backend.data).toEqual([
      [0, 100],
      [30_000, null],
      [60_000, 0],
    ]);
    expect(frontend.data).toEqual([
      [0, 400],
      [30_000, null],
      [60_000, 510],
    ]);
    expect(legacy.data).toEqual([
      [0, null],
      [30_000, 520],
      [60_000, null],
    ]);
    expect(legacy.stack).toBeUndefined();
    expect(legacy.markPoint.data).toEqual([{ name: "latest", coord: model.latest }]);
    expect(legacy.markLine.data).toEqual([{ xAxis: 30_000 }]);
    expect(legacy.markLine.lineStyle.type).toBe("dashed");
    expect(legacy.markLine.label.show).toBe(false);
    expect(option.animation).toBe(false);
    expect(option.tooltip).toMatchObject({ trigger: "axis", confine: true });
    expect(option.xAxis).toMatchObject({ min: model.start, max: model.end });
    expect(option.yAxis).toMatchObject({ max: model.yMax, interval: model.yInterval });
    expect(option.yAxis.min).toBe(0);
    expect(option.yAxis.max).toBeGreaterThanOrEqual(520);
    const split = option.tooltip.formatter([{ value: [0, 100] }]);
    expect(split).toContain("Backend: 100 MB");
    expect(split).toContain("Frontend: 400 MB");
    expect(split).toContain("Total: 500 MB");
    expect(split).not.toContain("UI reload");
    const old = option.tooltip.formatter([{ value: [30_000, 520] }]);
    expect(old).toContain("Breakdown unavailable");
    expect(old).toContain("Total: 520 MB");
    expect(old).toContain("UI reload 1");
    expect(memoryHistoryAriaLabel(model)).toContain("Backend and Frontend stacked");
    expect(memoryHistoryAriaLabel(model)).toContain("UI reload 1");
    expect(option.xAxis.axisLabel.formatter(60_000)).toBe("now");
    expect(option.xAxis.axisLabel.formatter(30_000)).toBe("30s ago");
    expect(option.tooltip.formatter([])).toBe("");
  });

  it("uses the supplied card-associated colours", () => {
    const model = memoryHistoryChartModel([sample(500, 0, 100)], 0)!;
    const option = buildMemoryHistoryChartOption(model, {
      accent: "#ff0000",
      backend: "#888888",
      text: "#111111",
      muted: "#222222",
      grid: "#333333",
      panel: "#444444",
      border: "#555555",
    }) as Record<string, any>;
    expect(option.series[0].lineStyle.color).toBe("#888888");
    expect(option.series[1].lineStyle.color).toBe("#ff0000");
    expect(option.tooltip.backgroundColor).toBe("#444444");
  });
});
