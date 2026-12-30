import { describe, expect, it } from "vitest";
import type { EChartsOption, LineSeriesOption } from "echarts";
import { deriveKanbanVelocity, KANBAN_EPIC_COLORS } from "../features/kanban/model/kanbanVelocity";
import { buildKanbanVelocityChartOption } from "../features/kanban/model/kanbanVelocityChart";
import {
  makeEpicSummary,
  makeTaskSummary,
  makeWorkspaceSummary,
  makeKanbanMetadata as makeMetadata,
} from "./factories/index";

import { coverageVariants, decodedCoverageMetadata } from "./factories/coverageMetadata";

function makeKanbanMetadata(overrides: Parameters<typeof makeMetadata>[0] = {}) {
  return makeMetadata({ implementationStartedAt: overrides.transitions?.[0]?.at, ...overrides });
}

it.each(
  coverageVariants.flatMap((variant) =>
    [4, 5].flatMap((count) =>
      (["weekly", "monthly"] as const).map((mode) => ({ variant, count, mode })),
    ),
  ),
)(
  "projects decoded $variant coverage into $mode tooltip at $count tickets",
  ({ variant, count, mode }) => {
    const tasks = Array.from({ length: count }, () =>
      makeTaskSummary({
        statusText: "✅ Done",
        completedAt: "2026-07-21T10:00:00Z",
        kanban: decodedCoverageMetadata(
          { implementationStartedAt: "2026-07-21T09:00:00Z" },
          variant,
        ),
      }),
    );
    tasks.push(
      makeTaskSummary({
        statusText: "✅ Done",
        completedAt: "2026-07-21T10:00:00Z",
        kanban: decodedCoverageMetadata({ implementationStartedAt: null }, variant),
      }),
    );
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] }),
      mode,
      new Date(2026, 6, 21, 12),
    );
    const bucket = model.buckets.find((bucket) => bucket.total > 0)!;
    expect(bucket.executionTime).toMatchObject({
      includedCount: count,
      excludedCount: 1,
      medianMs: 3600000,
    });
    const option = buildKanbanVelocityChartOption(model);
    const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
    const index = model.buckets.indexOf(bucket);
    const series = option.series as Array<{ name: string; data: unknown[] }>;
    const text = formatter(
      series.map((entry) => ({
        seriesName: entry.name,
        axisValueLabel: bucket.label,
        data: entry.data[index],
      })),
    );
    expect(text).toContain(
      count === 5
        ? "60 min (5 tickets, 1 excluded)"
        : "fewer than 5 tickets (4 tickets, 1 excluded)",
    );
    const median = series[series.length - 1].data[index] as { value: number | null };
    expect(median.value).toBe(count === 5 ? 1 : null);
  },
);

it("shows all 12 monthly labels, full date tooltips and connected floored median points", () => {
  const tasks = [0, 2].flatMap((month) =>
    Array.from({ length: 5 }, () =>
      makeTaskSummary({
        statusText: "✅ Done",
        completedAt: new Date(2026, month, 15, 12).toISOString(),
        kanban: makeMetadata({
          implementationStartedAt: new Date(2026, month, 15, 11).toISOString(),
        }),
      }),
    ),
  );
  const model = deriveKanbanVelocity(
    makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] }),
    "monthly",
    new Date(2026, 2, 31, 12),
  );
  const option = buildKanbanVelocityChartOption(model);
  expect(xAxisData(option)).toEqual(model.buckets.map((bucket) => bucket.label));
  expect(option.dataZoom).toEqual([expect.objectContaining({ startValue: 0, endValue: 11 })]);
  const series = option.series as Array<{ name: string; connectNulls?: boolean; data: unknown[] }>;
  const line = series[series.length - 1];
  expect(line.name).toBe("Median execution time");
  expect(line.connectNulls).toBe(true);
  expect(line.data.slice(9)).toEqual([
    expect.objectContaining({ value: 1 }),
    expect.objectContaining({ value: null }),
    expect.objectContaining({ value: 1 }),
  ]);
  const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
  expect(
    formatter([{ axisValueLabel: "Mar 2026", seriesName: line.name, data: line.data[11] }]),
  ).toContain("March 1, 2026 through March 31, 2026");
});

function chartWorkspace() {
  return makeWorkspaceSummary({
    epics: [
      makeEpicSummary({
        id: "E0007",
        slug: "repohub-gui",
        tasks: [
          makeTaskSummary({
            id: "T0001",
            statusText: "✅ Done",
            createdDate: "2026-01-01T00:00:00Z",
            kanban: makeKanbanMetadata({
              transitions: [
                { at: "2026-07-20T09:00:00Z", fromLane: "Intake", toLane: "Coding", reason: null },
              ],
            }),
            completedAt: "2026-07-21T09:00:00Z",
          }),
          makeTaskSummary({
            id: "T0002",
            statusText: "✅ Done",
            createdDate: "2026-01-01T00:00:00Z",
            kanban: makeKanbanMetadata({
              transitions: [
                { at: "2026-07-14T00:00:00Z", fromLane: "Intake", toLane: "Coding", reason: null },
              ],
            }),
            completedAt: "2026-07-14T09:00:00Z",
          }),
        ],
      }),
      makeEpicSummary({
        id: "E0001",
        slug: "harness-improvements",
        tasks: [
          makeTaskSummary({
            id: "T0003",
            statusText: "✅ Done",
            createdDate: "2026-01-01T00:00:00Z",
            kanban: makeKanbanMetadata({
              transitions: [
                { at: "2026-07-20T00:00:00Z", fromLane: "Intake", toLane: "Coding", reason: null },
              ],
            }),
            completedAt: "2026-07-20T10:00:00Z",
          }),
        ],
      }),
    ],
  });
}

function atThresholdWorkspace() {
  return makeWorkspaceSummary({
    epics: [
      makeEpicSummary({
        id: "E0007",
        slug: "repohub-gui",
        tasks: Array.from({ length: 5 }, (_, index) =>
          makeTaskSummary({
            id: `T10${index}`,
            statusText: "✅ Done",
            createdDate: "2026-01-01T00:00:00Z",
            kanban: makeKanbanMetadata({
              transitions: [
                {
                  at: `2026-07-20T0${index}:00:00Z`,
                  fromLane: "Intake",
                  toLane: "Coding",
                  reason: null,
                },
              ],
            }),
            completedAt: `2026-07-21T0${index}:00:00Z`,
          }),
        ),
      }),
    ],
  });
}

function xAxisData(option: EChartsOption): string[] {
  const axis = Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis;
  return (((axis ?? {}) as { data?: string[] }).data ?? []) as string[];
}

function yAxes(option: EChartsOption) {
  return Array.isArray(option.yAxis) ? option.yAxis : [option.yAxis];
}

function dataZoom(option: EChartsOption) {
  return Array.isArray(option.dataZoom) ? option.dataZoom : [option.dataZoom];
}

function firstDataZoomRange(option: EChartsOption) {
  const [firstZoom] = dataZoom(option) as Array<{ startValue?: number; endValue?: number }>;
  return { startValue: firstZoom?.startValue, endValue: firstZoom?.endValue };
}

function relativeLuminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const left = relativeLuminance(a) + 0.05;
  const right = relativeLuminance(b) + 0.05;
  return Math.max(left, right) / Math.min(left, right);
}

it.each(["daily", "weekly", "monthly"] as const)(
  "keeps the %s median path and points legible over every epic and the plot",
  (mode) => {
    const model = deriveKanbanVelocity(atThresholdWorkspace(), mode, new Date(2026, 6, 21, 12));
    const option = buildKanbanVelocityChartOption(model);
    const [outline, line] = (option.series as LineSeriesOption[]).filter(
      (series) => series.type === "line",
    );
    const foreground = String(line.lineStyle?.color);
    const edge = String(outline.lineStyle?.color);
    for (const surface of [...KANBAN_EPIC_COLORS, "#393b40"]) {
      expect(
        Math.max(contrast(foreground, surface), contrast(edge, surface)),
        surface,
      ).toBeGreaterThanOrEqual(3);
    }
    expect(contrast(foreground, edge)).toBeGreaterThanOrEqual(3);
    expect(outline.z).toBeLessThan(line.z!);
    expect(outline.lineStyle?.width).toBeGreaterThan(line.lineStyle!.width!);
    expect(outline.yAxisIndex).toBe(line.yAxisIndex);
    expect(outline.connectNulls).toBe(line.connectNulls);
    expect(line.itemStyle).toMatchObject({ color: foreground, borderColor: edge });
    expect(line.itemStyle!.borderWidth).toBeGreaterThan(0);
    expect(outline.data).toEqual(
      line.data!.map((point) => (point as { value: number | null }).value),
    );
    expect(outline.data).toContain(24);
    expect(outline.data).toContain(null);

    const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
    const index = outline.data!.indexOf(24);
    const params = [
      { seriesName: outline.name, data: outline.data![index] },
      { seriesName: line.name, data: line.data![index] },
    ];
    expect(formatter(params)).toBe(formatter(params.slice(1)));
  },
);

describe("kanban velocity chart options", () => {
  it("keeps daily buckets chronological while defaulting the viewport to all 30 days without a visible slider", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);

    expect(model.buckets).toHaveLength(30);
    expect(model.buckets[0]?.key).toBe("2026-06-22");
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-07-21");
    expect(xAxisData(option)).toEqual(model.buckets.map((bucket) => bucket.label));
    expect(firstDataZoomRange(option)).toEqual({ startValue: 0, endValue: 29 });
    expect(dataZoom(option)).toEqual([
      expect.objectContaining({ startValue: 0, endValue: 29, type: "inside" }),
    ]);
    expect(dataZoom(option)).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "slider" })]),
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

  it("builds one stacked series per contributing epic plus one rolling median execution-time line", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);
    const series = Array.isArray(option.series) ? option.series : [option.series];

    expect(series.filter((entry) => entry?.type === "bar")).toHaveLength(2);
    expect(yAxes(option)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Completed", minInterval: 1, type: "value" }),
        expect.objectContaining({ name: "7-day rolling median", type: "value" }),
      ]),
    );
    expect(series).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "E0007",
          stack: "completed",
          type: "bar",
          yAxisIndex: 0,
          data: expect.arrayContaining([
            expect.objectContaining({
              value: 1,
              epicDetailLabel: "E0007 — repohub-gui",
              executionTime: expect.objectContaining({ includedCount: 1 }),
            }),
          ]),
        }),
        expect.objectContaining({
          name: "E0001",
          stack: "completed",
          type: "bar",
          yAxisIndex: 0,
          data: expect.arrayContaining([
            expect.objectContaining({ value: 1, epicDetailLabel: "E0001 — harness-improvements" }),
          ]),
        }),
        expect.objectContaining({
          name: "7-day rolling median execution time",
          type: "line",
          yAxisIndex: 1,
          connectNulls: false,
          data: expect.arrayContaining([
            expect.objectContaining({
              rolling: true,
              value: expect.any(Number),
              executionTime: expect.objectContaining({ includedCount: 2, medianMs: 61200000 }),
            }),
            expect.objectContaining({
              value: null,
              executionTime: expect.objectContaining({ includedCount: 0 }),
            }),
          ]),
        }),
      ]),
    );
  });

  it.each(
    (["weekly"] as const).flatMap((mode) =>
      [
        { scenario: "internal and edge gaps", hours: [null, 1, 999, null, 3, null] },
        { scenario: "one isolated observation", hours: [null, null, 2, null, null, null] },
        { scenario: "no observations", hours: [null, null, null, null, null, null] },
        { scenario: "adjacent observations", hours: [1, 2, 3, 4, 5, 6] },
      ].map((fixture) => ({ mode, ...fixture })),
    ),
  )("connects only real points for $scenario in $mode mode", ({ mode, hours }) => {
    const model = deriveKanbanVelocity(atThresholdWorkspace(), mode, new Date(2026, 6, 21, 12));
    const [legend] = model.legend;
    model.buckets = model.buckets.slice(0, hours.length).map((bucket, index) => {
      const value = hours[index];
      const count = value === null ? 0 : value === 999 ? 4 : 5;
      return {
        ...bucket,
        total: count,
        segments: [{ ...legend, count }],
        executionTime: {
          medianMs: value === null ? null : value * 3600000,
          includedCount: count,
          excludedCount: 0,
        },
      };
    });
    const original = structuredClone(model);
    const option = buildKanbanVelocityChartOption(model);
    const series = option.series as Array<{
      name: string;
      data: Array<{ value: number | null; executionTime: unknown }>;
    }>;
    const line = series[series.length - 1];
    expect(line).toMatchObject({ connectNulls: true, symbol: "circle", smooth: false });
    expect(line.data.map((point) => point.value)).toEqual(
      hours.map((value) => (value === 999 ? null : value)),
    );
    expect(line.data.map((point) => point.executionTime)).toEqual(
      model.buckets.map((bucket) => bucket.executionTime),
    );
    expect(xAxisData(option)).toEqual(model.buckets.map((bucket) => bucket.label));
    expect(series[0].data.map((point) => point.value)).toEqual(
      model.buckets.map((bucket) => bucket.total),
    );
    const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
    hours.forEach((value, index) => {
      if (value !== null && value !== 999) return;
      const text = formatter(
        series.map((entry) => ({
          seriesName: entry.name,
          axisValueLabel: model.buckets[index].label,
          data: entry.data[index],
        })),
      );
      expect(text).toContain(
        value === 999
          ? "unavailable — fewer than 5 tickets (4 tickets, 0 excluded)"
          : "unavailable (0 tickets, 0 excluded)",
      );
    });
    const withoutOutlier = {
      ...model,
      buckets: model.buckets.map((bucket) => ({
        ...bucket,
        executionTime: {
          ...bucket.executionTime,
          medianMs: bucket.total === 4 ? null : bucket.executionTime.medianMs,
        },
      })),
    };
    const [, axis] = yAxes(option) as Array<{ max?: number }>;
    const [, axisWithoutOutlier] = yAxes(buildKanbanVelocityChartOption(withoutOutlier)) as Array<{
      max?: number;
    }>;
    expect(axis.max).toBe(axisWithoutOutlier.max);
    expect(model).toEqual(original);
  });

  it("plots at-threshold bucket medians while low-sample buckets do not scale the execution-time axis", () => {
    const belowFloor = buildKanbanVelocityChartOption(
      deriveKanbanVelocity(chartWorkspace(), "weekly", new Date(2026, 6, 21, 12, 0)),
    );
    const belowFloorSeries = Array.isArray(belowFloor.series)
      ? belowFloor.series
      : [belowFloor.series];
    const belowFloorLine = belowFloorSeries.find(
      (series) => (series as { name?: string })?.name === "Median execution time",
    ) as {
      data?: Array<{ value?: number | null }>;
    };
    const [, belowFloorLeadAxis] = yAxes(belowFloor) as Array<{ max?: number }>;

    expect(belowFloorLine.data?.some((point) => point.value !== null)).toBe(false);
    expect(belowFloorLeadAxis?.max).toBe(1);

    const atThreshold = buildKanbanVelocityChartOption(
      deriveKanbanVelocity(atThresholdWorkspace(), "weekly", new Date(2026, 6, 21, 12, 0)),
    );
    const atThresholdSeries = Array.isArray(atThreshold.series)
      ? atThreshold.series
      : [atThreshold.series];
    const atThresholdLine = atThresholdSeries.find(
      (series) => (series as { name?: string })?.name === "Median execution time",
    ) as {
      data?: Array<{ value?: number | null }>;
    };

    expect(atThresholdLine.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          value: 24,
          executionTime: expect.objectContaining({ includedCount: 5, medianMs: 86400000 }),
        }),
      ]),
    );
  });

  it("formats chart hover details with compact bucket labels, epic slugs, execution time, and escaping", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);
    const tooltip = option.tooltip as { formatter?: (params: unknown) => string };

    expect(
      tooltip.formatter?.([
        {
          axisValueLabel: "Jul 21",
          marker: "● ",
          seriesName: "E0007",
          data: {
            value: 2,
            epicDetailLabel: "E0007 — repohub-gui<script>",
            executionTime: { medianMs: 86400000, includedCount: 1, excludedCount: 1 },
          },
        },
        {
          axisValueLabel: "Jul 21",
          marker: "● ",
          seriesName: "E0001",
          data: { value: 0, epicDetailLabel: "E0001 — harness-improvements" },
        },
        {
          axisValueLabel: "Jul 21",
          seriesName: "Median execution time",
          data: {
            value: 24,
            executionTime: { medianMs: 86400000, includedCount: 1, excludedCount: 1 },
          },
        },
      ]),
    ).toContain("E0007 — repohub-gui&lt;script&gt;: 2");
    expect(
      tooltip.formatter?.([
        {
          axisValueLabel: "Jul 21",
          seriesName: "Median execution time",
          data: {
            value: null,
            executionTime: { medianMs: 86400000, includedCount: 1, excludedCount: 1 },
          },
        },
      ]),
    ).toContain("Median execution time: unavailable — fewer than 5 tickets (1 ticket, 1 excluded)");
    expect(
      tooltip.formatter?.([
        {
          axisValueLabel: "Jul 21",
          seriesName: "Median execution time",
          data: {
            value: 24,
            executionTime: { medianMs: 86400000, includedCount: 5, excludedCount: 1 },
          },
        },
      ]),
    ).toContain("Median execution time: 1440 min (5 tickets, 1 excluded)");
    expect(
      tooltip.formatter?.([
        {
          axisValueLabel: "Jul 21",
          data: {
            value: 0,
            epicDetailLabel: "E0001 — harness-improvements",
            executionTime: { medianMs: null, includedCount: 0, excludedCount: 2 },
          },
        },
      ]),
    ).toBe(
      "Jul 21<br/>No completed tasks<br/>Median execution time: unavailable (0 tickets, 2 excluded)",
    );
  });

  it.each(["weekly"] as const)("uses ticket wording for tooltip edge cases in %s mode", (mode) => {
    const option = buildKanbanVelocityChartOption(
      deriveKanbanVelocity(chartWorkspace(), mode, new Date(2026, 6, 21, 12, 0)),
    );
    const tooltip = option.tooltip as { formatter: (params: unknown) => string };
    const cases = [
      [undefined, "unavailable (0 tickets, 0 excluded)"],
      [
        { medianMs: null, includedCount: 0, excludedCount: 0 },
        "unavailable (0 tickets, 0 excluded)",
      ],
      [
        { medianMs: 86400000, includedCount: 1, excludedCount: 1 },
        "unavailable — fewer than 5 tickets (1 ticket, 1 excluded)",
      ],
      [
        { medianMs: 86400000, includedCount: 4, excludedCount: 2 },
        "unavailable — fewer than 5 tickets (4 tickets, 2 excluded)",
      ],
      [
        { medianMs: 86400000, includedCount: 5, excludedCount: 0 },
        "1440 min (5 tickets, 0 excluded)",
      ],
      [
        { medianMs: null, includedCount: 5, excludedCount: 2 },
        "unavailable (5 tickets, 2 excluded)",
      ],
    ] as const;

    for (const [executionTime, expected] of cases) {
      const text = tooltip.formatter([
        { axisValueLabel: "Bucket", data: { value: 0, executionTime } },
      ]);
      expect(text).toBe(`Bucket<br/>No completed tasks<br/>Median execution time: ${expected}`);
      expect(text).not.toMatch(/\bsamples?\b/i);
    }
  });

  it("uses readable theme tokens for horizontal and vertical axis labels", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", new Date(2026, 6, 21, 12, 0));
    const option = buildKanbanVelocityChartOption(model);
    const xAxis = (Array.isArray(option.xAxis) ? option.xAxis[0] : option.xAxis) as {
      axisLabel?: { color?: string };
    };
    const [completedAxis, leadAxis] = yAxes(option) as Array<{
      nameTextStyle?: { color?: string };
      axisLabel?: { color?: string; formatter?: (value: number) => string };
    }>;

    expect(xAxis?.axisLabel?.color).toBe("var(--text-soft)");
    expect(completedAxis?.nameTextStyle?.color).toBe("var(--text-soft)");
    expect(completedAxis?.axisLabel?.color).toBe("var(--text-soft)");
    expect(leadAxis?.nameTextStyle?.color).toBe("var(--text-soft)");
    expect(leadAxis?.axisLabel?.color).toBe("var(--text-soft)");
    expect(leadAxis?.axisLabel?.formatter?.(12)).toBe("720 min");
    expect(leadAxis?.axisLabel?.formatter?.(36)).toBe("2160 min");
  });
});

describe("Daily rolling chart presentation", () => {
  const now = new Date(2026, 6, 21, 12, 0);
  const lineOf = (option: EChartsOption) => {
    const series = option.series as Array<{ name: string; type: string; data: unknown[] }>;
    return series[series.length - 1];
  };

  it("plots rolling values with real gaps and keeps Weekly bridging and labels", () => {
    const daily = buildKanbanVelocityChartOption(
      deriveKanbanVelocity(chartWorkspace(), "daily", now),
    );
    expect(lineOf(daily)).toMatchObject({
      name: "7-day rolling median execution time",
      connectNulls: false,
      smooth: false,
    });
    const weekly = buildKanbanVelocityChartOption(
      deriveKanbanVelocity(chartWorkspace(), "weekly", now),
    );
    expect(lineOf(weekly)).toMatchObject({ name: "Median execution time", connectNulls: true });
    expect(JSON.stringify(daily.aria)).toContain("7-day rolling median");
    expect(JSON.stringify(weekly.aria)).not.toContain("rolling");
  });

  it("breaks the Daily line at empty windows and plots single-ticket windows without a floor", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", now);
    const line = lineOf(buildKanbanVelocityChartOption(model)) as {
      data: Array<{ value: number | null }>;
    };
    const values = line.data.map((point) => point.value);
    expect(values).toEqual(
      model.buckets.map((bucket) =>
        bucket.rollingExecutionTime!.medianMs === null
          ? null
          : bucket.rollingExecutionTime!.medianMs / 3600000,
      ),
    );
    expect(values.some((value) => value === null)).toBe(true);
    expect(values.some((value) => value !== null)).toBe(true);
    expect(
      model.buckets[model.buckets.length - 1].rollingExecutionTime!.includedCount,
    ).toBeGreaterThan(0);
  });

  it("shows the canonical daily total independently of rolling samples for partial or reordered payloads", () => {
    const option = buildKanbanVelocityChartOption(
      deriveKanbanVelocity(chartWorkspace(), "daily", now),
    );
    const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
    const series = option.series as Array<{ name: string; data: unknown[] }>;
    const labels = (option.xAxis as { data: string[] }).data;
    const index = labels.length - 1;
    const params = series.map((entry) => ({
      seriesName: entry.name,
      axisValueLabel: labels[index],
      data: entry.data[index],
    }));
    for (const ordered of [
      params,
      [...params].reverse(),
      [params[0]],
      [params[params.length - 1]],
    ]) {
      const text = formatter(ordered);
      expect(text).toContain("Completed: 1 ticket");
      expect(text).toContain("7-day rolling median execution time: 1020 min");
      expect(text).not.toContain("2 tickets");
      expect(text).not.toContain("fewer than");
    }
    const empty = formatter([
      {
        axisValueLabel: "x",
        data: {
          value: 0,
          executionTime: { medianMs: null, includedCount: 0, excludedCount: 0 },
          rolling: true,
          dailyTotal: 0,
        },
      },
    ]);
    expect(empty).toContain("Completed: 0 tickets");
    expect(empty).toContain("7-day rolling median execution time: unavailable");
  });

  it("keeps day totals distinct from same-day and rolling populations, including zero days", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", now);
    const bucket = model.buckets[model.buckets.length - 1];
    bucket.total = 7;
    bucket.segments = model.legend.map((entry, index) => ({
      ...entry,
      count: index === 0 ? 5 : 2,
    }));
    bucket.executionTime = { medianMs: 120000, includedCount: 3, excludedCount: 4 };
    bucket.rollingExecutionTime = { medianMs: 2700000, includedCount: 131, excludedCount: 9 };
    const option = buildKanbanVelocityChartOption(model);
    const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
    const series = option.series as Array<{ name: string; data: unknown[] }>;
    const params = series.map((entry) => ({ seriesName: entry.name, data: entry.data.at(-1) }));
    for (const payload of [params, [...params].reverse(), [params[0]], [params.at(-1)]]) {
      const text = formatter(payload);
      expect(text).toContain("Completed: 7 tickets");
      expect(text).toContain("7-day rolling median execution time: 45 min");
      expect(text).not.toContain("131");
      expect(text).not.toContain("excluded");
    }
    bucket.total = 0;
    bucket.segments = [];
    bucket.rollingExecutionTime = { medianMs: 0, includedCount: 1, excludedCount: 0 };
    const zeroOption = buildKanbanVelocityChartOption(model);
    const zeroSeries = zeroOption.series as Array<{ name: string; data: unknown[] }>;
    const zero = formatter(
      zeroSeries.map((entry) => ({ seriesName: entry.name, data: entry.data.at(-1) })),
    );
    expect(zero).toContain("Completed: 0 tickets");
    expect(zero).toContain("7-day rolling median execution time: 0 min");
    const missing = formatter([
      { data: { value: 0, rolling: true, executionTime: bucket.rollingExecutionTime } },
    ]);
    expect(missing).toContain("Completed: unavailable");
  });

  it("shows the day's own median beside the rolling median, with a one-ticket minimum and unavailable when none", () => {
    const model = deriveKanbanVelocity(chartWorkspace(), "daily", now);
    const bucket = model.buckets[model.buckets.length - 1];
    bucket.total = 1;
    bucket.segments = model.legend.slice(0, 1).map((entry) => ({ ...entry, count: 1 }));
    bucket.executionTime = { medianMs: 60 * 60000, includedCount: 1, excludedCount: 0 };
    bucket.rollingExecutionTime = { medianMs: 25 * 60000, includedCount: 4, excludedCount: 0 };
    const format = (
      option: EChartsOption,
      params: (series: Array<{ name: string; data: unknown[] }>) => unknown[],
    ) =>
      (option.tooltip as { formatter: (params: unknown) => string }).formatter(
        params(option.series as Array<{ name: string; data: unknown[] }>),
      );
    const payloads = (series: Array<{ name: string; data: unknown[] }>) =>
      series.map((entry) => ({ seriesName: entry.name, data: entry.data.at(-1) }));
    const option = buildKanbanVelocityChartOption(model);
    const text = format(option, payloads);
    expect(text).toContain("Daily median execution time: 60 min");
    expect(text).toContain("7-day rolling median execution time: 25 min");
    expect(text).not.toContain("fewer than");
    expect(text.indexOf("Daily median")).toBeLessThan(text.indexOf("7-day rolling"));

    bucket.executionTime = { medianMs: 0, includedCount: 1, excludedCount: 0 };
    expect(format(buildKanbanVelocityChartOption(model), payloads)).toContain(
      "Daily median execution time: 0 min",
    );

    bucket.executionTime = { medianMs: null, includedCount: 0, excludedCount: 2 };
    const unavailable = format(buildKanbanVelocityChartOption(model), payloads);
    expect(unavailable).toContain("Daily median execution time: unavailable");
    expect(unavailable).toContain("7-day rolling median execution time: 25 min");
  });

  it("keeps the Weekly and Monthly tooltips free of the daily median row", () => {
    for (const mode of ["weekly", "monthly"] as const) {
      const model = deriveKanbanVelocity(chartWorkspace(), mode, now);
      const option = buildKanbanVelocityChartOption(model);
      const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
      const series = option.series as Array<{ name: string; data: unknown[] }>;
      const text = formatter(
        series.map((entry) => ({ seriesName: entry.name, data: entry.data.at(-1) })),
      );
      expect(text).toContain("Median execution time");
      expect(text).not.toContain("Daily median execution time");
    }
  });
});
