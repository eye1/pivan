import { describe, expect, it } from "vitest";
import { memoryHistoryChartModel } from "../features/preferences/domain/memorySparkline";
import {
  buildMemoryHistoryChartOption,
  memoryHistoryAriaLabel,
} from "../features/preferences/ui/memoryHistoryChartOption";

const sample = (mb: number, seconds: number) => ({
  valueKb: mb * 1024,
  collectedAtMs: seconds * 1000,
});

const tooltipText = (
  model: NonNullable<ReturnType<typeof memoryHistoryChartModel>>,
  at: number,
  mb: number,
) =>
  (buildMemoryHistoryChartOption(model) as Record<string, any>).tooltip.formatter([
    { value: [at, mb] },
  ]) as string;

describe("memory history tooltip and aria text", () => {
  const model = memoryHistoryChartModel([sample(1200, 3_000), sample(1300, 3_540)], 3_600_000, [
    { sequence: 2, atMs: 3_540_000 },
  ])!;

  it("shows one time-and-value line, adding the reload only near a marker", () => {
    const plain = tooltipText(model, 3_000_000, 1200);
    expect(plain).toMatch(/^\d{1,2}:\d{2}(?:\s?[AP]M)? · 1\.17 GB$/);
    const near = tooltipText(model, 3_540_000, 1300).split("<br/>");
    expect(near[0]).toMatch(/ · 1\.27 GB$/);
    expect(near[1]).toMatch(/^UI reload 2 — /);
  });

  it("keeps the accessible meaning and mentions reloads when present", () => {
    expect(memoryHistoryAriaLabel(null)).toMatch(/^Physical footprint history;/);
    const label = memoryHistoryAriaLabel(model);
    expect(label).toMatch(/dashed vertical lines mark UI reloads/);
    expect(label).toMatch(/1 UI reload, latest: UI reload 2 — /);
  });
});

describe("buildMemoryHistoryChartOption", () => {
  it("returns no series without a model", () => {
    expect(buildMemoryHistoryChartOption(null)).toEqual({ animation: false, series: [] });
  });

  it("describes a quiet accent line with area fill, latest marker and dashed reload lines", () => {
    const model = memoryHistoryChartModel(
      [sample(500, 0), sample(520, 30), sample(510, 60)],
      60_000,
      [
        { sequence: 1, atMs: 15_000 },
        { sequence: 2, atMs: 45_000 },
      ],
    )!;
    const option = buildMemoryHistoryChartOption(model);
    expect(option.animation).toBe(false);
    const [series] = option.series as Array<Record<string, any>>;
    expect(series.type).toBe("line");
    expect(series.showSymbol).toBe(false);
    expect(series.data).toEqual(model.points);
    expect(series.smooth).toBe(false);
    expect(series.lineStyle.width).toBeLessThanOrEqual(1.5);
    expect(series.areaStyle.color.colorStops).toHaveLength(2);
    expect(series.areaStyle.color.colorStops[1].color).toMatch(/, 0\)$/);
    expect(series.markPoint.data).toEqual([{ name: "latest", coord: model.latest }]);
    expect(series.markLine.data).toEqual([{ xAxis: 15_000 }, { xAxis: 45_000 }]);
    expect(series.markLine.lineStyle.type).toBe("dashed");
    expect(series.markLine.label.show).toBe(false);
    expect(option.xAxis).toMatchObject({ min: model.start, max: model.end });
    expect(option.yAxis).toMatchObject({
      min: model.yMin,
      max: model.yMax,
      interval: model.yInterval,
    });
    expect(option.tooltip).toMatchObject({ trigger: "axis", confine: true });
  });

  it("formats the tooltip from the hovered sample and x labels from the explicit clock", () => {
    const model = memoryHistoryChartModel([sample(500, 0)], 60_000)!;
    const option = buildMemoryHistoryChartOption(model) as Record<string, any>;
    expect(option.tooltip.formatter([{ value: [0, 500] }])).toMatch(/ · 500 MB$/);
    expect(option.tooltip.formatter([])).toBe("");
    expect(option.xAxis.axisLabel.formatter(60_000)).toBe("now");
    expect(option.xAxis.axisLabel.formatter(30_000)).toBe("30s ago");
  });

  it("uses the supplied theme colours", () => {
    const model = memoryHistoryChartModel([sample(500, 0)], 0)!;
    const option = buildMemoryHistoryChartOption(model, {
      accent: "#ff0000",
      text: "#111111",
      muted: "#222222",
      grid: "#333333",
      panel: "#444444",
      border: "#555555",
    }) as Record<string, any>;
    expect(option.series[0].lineStyle.color).toBe("#ff0000");
    expect(option.series[0].areaStyle.color.colorStops[0].color).toBe("rgba(255, 0, 0, 0.28)");
    expect(option.tooltip.backgroundColor).toBe("#444444");
  });
});
