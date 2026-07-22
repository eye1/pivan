import { describe, expect, it } from "vitest";
import type { EChartsOption } from "echarts";
import { deriveKanbanVelocity } from "../lib/kanbanVelocity";
import { buildKanbanVelocityChartOption } from "../lib/kanbanVelocityChart";
import { makeEpicSummary, makeTaskSummary, makeWorkspaceSummary } from "./factories";

function chartWorkspace() {
  return makeWorkspaceSummary({
    epics: [
      makeEpicSummary({
        id: "E0007",
        slug: "repohub-gui",
        tasks: [
          makeTaskSummary({
            id: "T001",
            statusText: "✅ Done",
            completedAt: "2026-07-21T09:00:00",
          }),
          makeTaskSummary({
            id: "T002",
            statusText: "✅ Done",
            completedAt: "2026-07-14T09:00:00",
          }),
        ],
      }),
      makeEpicSummary({
        id: "E0001",
        slug: "harness-improvements",
        tasks: [
          makeTaskSummary({
            id: "T003",
            statusText: "✅ Done",
            completedAt: "2026-07-20T10:00:00",
          }),
        ],
      }),
    ],
  });
}

function xAxisData(option: EChartsOption): string[] {
  const axis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis;
  return (((axis ?? {}) as { data?: string[] }).data ?? []) as string[];
}

function dataZoom(option: EChartsOption) {
  return Array.isArray(option.dataZoom) ? option.dataZoom : [option.dataZoom];
}

function firstDataZoomRange(option: EChartsOption) {
  const [firstZoom] = dataZoom(option) as Array<{ startValue?: number; endValue?: number }>;
  return { startValue: firstZoom?.startValue, endValue: firstZoom?.endValue };
}

describe("kanban velocity chart options", () => {
  it("keeps daily buckets chronological while defaulting the viewport to the latest day", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);

    expect(model.buckets).toHaveLength(30);
    expect(model.buckets[0]?.key).toBe("2026-06-22");
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-07-21");
    expect(xAxisData(option)).toEqual(model.buckets.map((bucket) => bucket.label));
    expect(firstDataZoomRange(option)).toEqual({ startValue: 9, endValue: 29 });
    expect(dataZoom(option)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ startValue: 9, endValue: 29, type: "inside" }),
        expect.objectContaining({ startValue: 9, endValue: 29, height: 12, type: "slider" }),
      ]),
    );
  });

  it("defaults weekly mode to all buckets while including the current week", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "weekly", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);

    expect(model.buckets).toHaveLength(12);
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-07-20");
    expect(firstDataZoomRange(option)).toEqual({ startValue: 0, endValue: 11 });
    expect(dataZoom(option)).toEqual(
      expect.arrayContaining([expect.objectContaining({ startValue: 0, endValue: 11 })]),
    );
  });

  it("builds one stacked series per contributing epic with bucket-aligned counts and slug tooltip metadata", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);
    const series = Array.isArray(option.series) ? option.series : [option.series];

    expect(series).toHaveLength(2);
    expect(series).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "E0007",
          stack: "completed",
          type: "bar",
          data: expect.arrayContaining([
            expect.objectContaining({ value: 1, epicDetailLabel: "E0007 — repohub-gui" }),
          ]),
        }),
        expect.objectContaining({
          name: "E0001",
          stack: "completed",
          type: "bar",
          data: expect.arrayContaining([
            expect.objectContaining({ value: 1, epicDetailLabel: "E0001 — harness-improvements" }),
          ]),
        }),
      ]),
    );
  });

  it("formats chart hover details with compact bucket labels and epic slugs", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);
    const tooltip = option.tooltip as { formatter?: (params: unknown) => string };

    expect(
      tooltip.formatter?.([
        {
          axisValueLabel: "Jul 21",
          marker: "● ",
          seriesName: "E0007",
          data: { value: 2, epicDetailLabel: "E0007 — repohub-gui" },
        },
        {
          axisValueLabel: "Jul 21",
          marker: "● ",
          seriesName: "E0001",
          data: { value: 0, epicDetailLabel: "E0001 — harness-improvements" },
        },
      ]),
    ).toContain("E0007 — repohub-gui: 2");
    expect(
      tooltip.formatter?.([
        {
          axisValueLabel: "Jul 21",
          data: { value: 0, epicDetailLabel: "E0001 — harness-improvements" },
        },
      ]),
    ).toBe("Jul 21<br/>No completed tasks");
  });
});
