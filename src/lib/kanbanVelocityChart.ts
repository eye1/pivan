import type { EChartsOption } from "echarts";
import type { KanbanVelocityModel } from "./kanbanVelocity";

type KanbanVelocityTooltipParam = {
  axisValue?: string | number;
  axisValueLabel?: string;
  marker?: string;
  seriesName?: string;
  value?: unknown;
  data?:
    | number
    | {
        value?: number;
        epicDetailLabel?: string;
      };
};

type KanbanVelocityDataZoomRange = {
  startValue: number;
  endValue: number;
  visibleBucketCount: number;
};

const DEFAULT_VISIBLE_BUCKETS: Record<KanbanVelocityModel["mode"], number> = {
  daily: 21,
  weekly: 12,
};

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

  return {
    animation: false,
    aria: {
      enabled: true,
      label: {
        description: `Kanban Velocity ${model.mode} stacked bar chart ending at ${latestBucket?.detailLabel ?? "the latest bucket"}.`,
      },
    },
    color: model.legend.map((entry) => entry.color),
    grid: {
      top: 18,
      right: 14,
      bottom: 62,
      left: 40,
    },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      confine: true,
      formatter: formatKanbanVelocityTooltip,
    },
    xAxis: {
      type: "category",
      data: labels,
      axisLabel: {
        interval: model.mode === "daily" ? 1 : 0,
        rotate: model.mode === "daily" ? 34 : 18,
        hideOverlap: true,
        fontSize: 10,
      },
    },
    yAxis: {
      type: "value",
      minInterval: 1,
      name: "Completed",
    },
    dataZoom: [
      {
        type: "inside",
        xAxisIndex: 0,
        filterMode: "none",
        zoomOnMouseWheel: false,
        moveOnMouseWheel: true,
        moveOnMouseMove: true,
        startValue: dataZoomRange.startValue,
        endValue: dataZoomRange.endValue,
      },
      {
        type: "slider",
        xAxisIndex: 0,
        filterMode: "none",
        height: 12,
        bottom: 16,
        startValue: dataZoomRange.startValue,
        endValue: dataZoomRange.endValue,
      },
    ],
    series: model.legend.map((entry) => ({
      name: entry.epicLabel,
      type: "bar",
      stack: "completed",
      barMaxWidth: 28,
      emphasis: { focus: "series" },
      itemStyle: { color: entry.color },
      data: model.buckets.map((bucket) => {
        const segment = bucket.segments.find((item) => item.epicId === entry.epicId);
        return {
          value: segment?.count ?? 0,
          epicDetailLabel: entry.epicDetailLabel,
        };
      }),
    })),
  };
}

function formatKanbanVelocityTooltip(params: unknown): string {
  const items = (Array.isArray(params) ? params : [params]) as KanbanVelocityTooltipParam[];
  const first = items[0];
  const title = first?.axisValueLabel ?? first?.axisValue ?? "Velocity bucket";
  const rows = items
    .map((item) => {
      const data = typeof item.data === "object" && item.data !== null ? item.data : null;
      const rawValue = data?.value ?? item.value ?? item.data ?? 0;
      const count = typeof rawValue === "number" ? rawValue : Number(rawValue);
      if (!Number.isFinite(count) || count <= 0) return null;
      const label = data?.epicDetailLabel ?? item.seriesName ?? "Epic";
      const marker = item.marker ?? "";
      return `${marker}${escapeHtml(label)}: ${count}`;
    })
    .filter((row): row is string => Boolean(row));

  if (!rows.length) {
    return `${escapeHtml(String(title))}<br/>No completed tasks`;
  }

  return `${escapeHtml(String(title))}<br/>${rows.join("<br/>")}`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
