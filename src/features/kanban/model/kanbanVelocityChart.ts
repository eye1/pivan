import type { EChartsOption } from "echarts";
import type {
  KanbanExecutionTimeStats,
  KanbanVelocityBucket,
  KanbanVelocityModel,
} from "./kanbanVelocity";
import {
  KANBAN_EXECUTION_TIME_BUCKET_SAMPLE_FLOOR,
  formatExecutionTimeDuration,
  getDisplayExecutionTimeMedianMs,
  getRollingExecutionTimeMedianMs,
  hasInsufficientExecutionTimeSamples,
} from "./kanbanVelocity";

type KanbanVelocityTooltipParam = {
  axisValue?: string | number;
  axisValueLabel?: string;
  marker?: string;
  seriesName?: string;
  value?: unknown;
  data?:
    | number
    | null
    | {
        value?: number | null;
        epicDetailLabel?: string;
        bucketDetailLabel?: string;
        executionTime?: KanbanExecutionTimeStats;
        rolling?: boolean;
        dailyTotal?: number;
        dailyExecutionTime?: KanbanExecutionTimeStats;
      };
};

type KanbanVelocityDataZoomRange = {
  startValue: number;
  endValue: number;
  visibleBucketCount: number;
};

type KanbanVelocityDataZoomOption = {
  type: "inside" | "slider";
  xAxisIndex: number;
  filterMode: "none";
  zoomOnMouseWheel?: boolean;
  moveOnMouseWheel?: boolean;
  moveOnMouseMove?: boolean;
  height?: number;
  bottom?: number;
  startValue: number;
  endValue: number;
};

const DEFAULT_VISIBLE_BUCKETS: Record<KanbanVelocityModel["mode"], number> = {
  daily: 30,
  weekly: 12,
  monthly: 12,
};
const MEDIAN_EXECUTION_TIME_SERIES_NAME = "Median execution time";
const ROLLING_EXECUTION_TIME_SERIES_NAME = "7-day rolling median execution time";
const EXECUTION_TIME_OUTLINE_SERIES_NAME = "Execution time outline";
const EXECUTION_TIME_LINE_COLOR = "#ffffff";
const EXECUTION_TIME_OUTLINE_COLOR = "#14161a";
const CHART_AXIS_TEXT_COLOR = "var(--text-soft)";
const HOUR_MS = 60 * 60 * 1000;

type LineExecutionTime = {
  stats: KanbanExecutionTimeStats;
  rolling: boolean;
  medianMs: number | null;
};

function selectLineExecutionTime(bucket: KanbanVelocityBucket): LineExecutionTime {
  if (bucket.rollingExecutionTime) {
    const stats = bucket.rollingExecutionTime;
    return { stats, rolling: true, medianMs: getRollingExecutionTimeMedianMs(stats) };
  }
  const stats = bucket.executionTime;
  return { stats, rolling: false, medianMs: getDisplayExecutionTimeMedianMs(stats) };
}

function getKanbanVelocityDefaultDataZoomRange(
  model: KanbanVelocityModel,
): KanbanVelocityDataZoomRange {
  const bucketCount = model.buckets.length;
  const visibleBucketCount = Math.min(bucketCount, DEFAULT_VISIBLE_BUCKETS[model.mode]);
  const endValue = Math.max(0, bucketCount - 1);
  const startValue = Math.max(0, bucketCount - visibleBucketCount);

  return { startValue, endValue, visibleBucketCount };
}

export function buildKanbanVelocityChartOption(model: KanbanVelocityModel): EChartsOption {
  const labels = model.buckets.map((bucket) => bucket.label);
  const latestBucket = model.buckets[model.buckets.length - 1];
  const dataZoomRange = getKanbanVelocityDefaultDataZoomRange(model);
  const hasScrollableViewport = dataZoomRange.visibleBucketCount < model.buckets.length;
  const dataZoom: KanbanVelocityDataZoomOption[] = [
    {
      type: "inside" as const,
      xAxisIndex: 0,
      filterMode: "none" as const,
      zoomOnMouseWheel: false,
      moveOnMouseWheel: true,
      moveOnMouseMove: true,
      startValue: dataZoomRange.startValue,
      endValue: dataZoomRange.endValue,
    },
  ];
  if (hasScrollableViewport) {
    dataZoom.push({
      type: "slider" as const,
      xAxisIndex: 0,
      filterMode: "none" as const,
      height: 12,
      bottom: 16,
      startValue: dataZoomRange.startValue,
      endValue: dataZoomRange.endValue,
    });
  }
  const medianData = model.buckets.map((bucket) => {
    const lineStats = selectLineExecutionTime(bucket);
    return {
      value: lineStats.medianMs === null ? null : lineStats.medianMs / HOUR_MS,
      ...(model.mode === "monthly" ? { bucketDetailLabel: bucket.detailLabel } : {}),
      executionTime: lineStats.stats,
      rolling: lineStats.rolling,
      ...(model.mode === "daily"
        ? { dailyTotal: bucket.total, dailyExecutionTime: bucket.executionTime }
        : {}),
    };
  });
  const hasPositiveMedian = medianData.some(({ value }) => value !== null && value > 0);
  const medianLine = {
    type: "line" as const,
    yAxisIndex: 1,
    connectNulls: model.mode !== "daily",
    smooth: false,
  };

  return {
    animation: false,
    aria: {
      enabled: true,
      label: {
        description: `Kanban Velocity ${model.mode} combined completion and ${model.mode === "daily" ? "7-day rolling median" : "median"} execution-time chart for ${model.period.detailLabel}, ending at ${latestBucket?.detailLabel ?? "the latest bucket"}.`,
      },
    },
    color: [...model.legend.map((entry) => entry.color), EXECUTION_TIME_LINE_COLOR],
    grid: {
      top: 22,
      right: 58,
      bottom: hasScrollableViewport ? 62 : 46,
      left: 40,
    },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      confine: true,
      backgroundColor: "var(--bg-panel)",
      borderColor: "var(--border-strong)",
      textStyle: { color: "var(--text-soft)" },
      formatter: formatKanbanVelocityTooltip,
    },
    xAxis: {
      type: "category",
      data: labels,
      axisLabel: {
        interval: 0,
        rotate: model.mode === "daily" ? 44 : 18,
        hideOverlap: true,
        fontSize: model.mode === "daily" ? 9 : 10,
        color: CHART_AXIS_TEXT_COLOR,
      },
    },
    yAxis: [
      {
        type: "value",
        minInterval: 1,
        name: "Completed",
        nameTextStyle: { color: CHART_AXIS_TEXT_COLOR },
        axisLabel: { color: CHART_AXIS_TEXT_COLOR },
      },
      {
        type: "value",
        name: model.mode === "daily" ? "7-day rolling median" : "Execution time",
        min: 0,
        nameTextStyle: { color: CHART_AXIS_TEXT_COLOR },
        axisLabel: {
          color: CHART_AXIS_TEXT_COLOR,
          formatter: (value: number) => formatExecutionTimeDuration(value * HOUR_MS) ?? "0 min",
        },
        splitLine: { show: false },
        max: hasPositiveMedian ? undefined : 1,
      },
    ],
    dataZoom,
    series: [
      ...model.legend.map((entry) => ({
        name: entry.epicLabel,
        type: "bar" as const,
        stack: "completed",
        yAxisIndex: 0,
        barMaxWidth: model.mode === "daily" ? 18 : 28,
        emphasis: { focus: "series" as const },
        itemStyle: { color: entry.color },
        data: model.buckets.map((bucket) => {
          const segment = bucket.segments.find((item) => item.epicId === entry.epicId);
          const lineStats = selectLineExecutionTime(bucket);
          return {
            value: segment?.count ?? 0,
            epicDetailLabel: entry.epicDetailLabel,
            ...(model.mode === "monthly" ? { bucketDetailLabel: bucket.detailLabel } : {}),
            executionTime: lineStats.stats,
            rolling: lineStats.rolling,
            ...(model.mode === "daily"
              ? { dailyTotal: bucket.total, dailyExecutionTime: bucket.executionTime }
              : {}),
          };
        }),
      })),
      {
        ...medianLine,
        name: EXECUTION_TIME_OUTLINE_SERIES_NAME,
        z: 3,
        silent: true,
        tooltip: { show: false },
        emphasis: { disabled: true },
        symbol: "none",
        lineStyle: { color: EXECUTION_TIME_OUTLINE_COLOR, width: 6 },
        data: medianData.map(({ value }) => value),
      },
      {
        ...medianLine,
        name:
          model.mode === "daily"
            ? ROLLING_EXECUTION_TIME_SERIES_NAME
            : MEDIAN_EXECUTION_TIME_SERIES_NAME,
        z: 4,
        symbol: "circle",
        symbolSize: 8,
        lineStyle: { color: EXECUTION_TIME_LINE_COLOR, width: 2 },
        itemStyle: {
          color: EXECUTION_TIME_LINE_COLOR,
          borderColor: EXECUTION_TIME_OUTLINE_COLOR,
          borderWidth: 2,
        },
        data: medianData,
      },
    ],
  };
}

function formatKanbanVelocityTooltip(params: unknown): string {
  const items = (
    (Array.isArray(params) ? params : [params]) as KanbanVelocityTooltipParam[]
  ).filter((item) => item?.seriesName !== EXECUTION_TIME_OUTLINE_SERIES_NAME);
  const first = items[0];
  const firstData = typeof first?.data === "object" && first.data !== null ? first.data : null;
  const title =
    firstData?.bucketDetailLabel ?? first?.axisValueLabel ?? first?.axisValue ?? "Velocity bucket";
  const { stats: executionTime, rolling } = findTooltipExecutionTime(items);
  const rows = items
    .map((item) => {
      if (
        item.seriesName === MEDIAN_EXECUTION_TIME_SERIES_NAME ||
        item.seriesName === ROLLING_EXECUTION_TIME_SERIES_NAME
      ) {
        return null;
      }
      const data = typeof item.data === "object" && item.data !== null ? item.data : null;
      const rawValue = data?.value ?? item.value ?? item.data ?? 0;
      const count = typeof rawValue === "number" ? rawValue : Number(rawValue);
      if (!Number.isFinite(count) || count <= 0) return null;
      const label = data?.epicDetailLabel ?? item.seriesName ?? "Epic";
      const marker = item.marker ?? "";
      return `${marker}${escapeHtml(label)}: ${count}`;
    })
    .filter((row): row is string => Boolean(row));

  const executionTimeRow = rolling
    ? formatTooltipRollingExecutionTime(executionTime)
    : formatTooltipExecutionTime(executionTime);
  if (rolling) {
    const dailyExecutionTimeRow = formatTooltipDailyExecutionTime(
      findTooltipDailyExecutionTime(items),
    );
    const total = items
      .map((item) =>
        typeof item.data === "object" && item.data !== null ? item.data.dailyTotal : undefined,
      )
      .find((value) => typeof value === "number" && Number.isInteger(value) && value >= 0);
    const totalRow =
      total === undefined
        ? "Completed: unavailable"
        : `Completed: ${total} ${total === 1 ? "ticket" : "tickets"}`;
    return [
      escapeHtml(String(title)),
      ...rows,
      totalRow,
      dailyExecutionTimeRow,
      executionTimeRow,
    ].join("<br/>");
  }
  if (!rows.length) {
    return `${escapeHtml(String(title))}<br/>No completed tasks<br/>${executionTimeRow}`;
  }

  return `${escapeHtml(String(title))}<br/>${rows.join("<br/>")}<br/>${executionTimeRow}`;
}

function findTooltipExecutionTime(items: KanbanVelocityTooltipParam[]): {
  stats: KanbanExecutionTimeStats | null;
  rolling: boolean;
} {
  for (const item of items) {
    const data = typeof item.data === "object" && item.data !== null ? item.data : null;
    if (data?.executionTime) return { stats: data.executionTime, rolling: data.rolling === true };
  }
  return { stats: null, rolling: false };
}

function findTooltipDailyExecutionTime(
  items: KanbanVelocityTooltipParam[],
): KanbanExecutionTimeStats | null {
  for (const item of items) {
    const data = typeof item.data === "object" && item.data !== null ? item.data : null;
    if (data?.dailyExecutionTime) return data.dailyExecutionTime;
  }
  return null;
}

function formatTooltipDailyExecutionTime(stats: KanbanExecutionTimeStats | null): string {
  const label = "Daily median execution time";
  const median = stats ? formatExecutionTimeDuration(stats.medianMs) : null;
  return `${label}: ${median ? escapeHtml(median) : "unavailable"}`;
}

function formatTooltipRollingExecutionTime(stats: KanbanExecutionTimeStats | null): string {
  const label = "7-day rolling median execution time";
  if (!stats) return `${label}: unavailable`;
  const median = formatExecutionTimeDuration(getRollingExecutionTimeMedianMs(stats));
  return `${label}: ${median ? escapeHtml(median) : "unavailable"}`;
}

function formatTooltipExecutionTime(stats: KanbanExecutionTimeStats | null): string {
  if (!stats) return "Median execution time: unavailable (0 tickets, 0 excluded)";
  const sampleLabel = stats.includedCount === 1 ? "ticket" : "tickets";
  const excludedLabel = stats.excludedCount === 1 ? "excluded" : "excluded";
  const displayMedian = getDisplayExecutionTimeMedianMs(stats);
  const median = formatExecutionTimeDuration(displayMedian);
  if (!median) {
    if (hasInsufficientExecutionTimeSamples(stats)) {
      return `Median execution time: unavailable — fewer than ${KANBAN_EXECUTION_TIME_BUCKET_SAMPLE_FLOOR} tickets (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
    }
    return `Median execution time: unavailable (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
  }
  return `Median execution time: ${escapeHtml(median)} (${stats.includedCount} ${sampleLabel}, ${stats.excludedCount} ${excludedLabel})`;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
