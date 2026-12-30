import type { EChartsOption } from "echarts";
import type { KanbanVelocityMode } from "./kanbanVelocity";
import { escapeHtml } from "./kanbanVelocityChart";
import { formatCost, type SessionCostModel } from "./kanbanSessionCost";

const AXIS_TEXT_COLOR = "var(--text-soft)";

const AXIS_AMOUNT = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

function tooltip(model: SessionCostModel, params: unknown): string {
  const first = (Array.isArray(params) ? params[0] : params) as { dataIndex?: number } | undefined;
  const bucket = model.buckets[first?.dataIndex ?? -1];
  if (!bucket) return "";
  const rows = bucket.entries.map((entry) => {
    const marker = `<span style="display:inline-block;width:10px;height:10px;border-radius:5px;margin-right:6px;background:${entry.color}"></span>`;
    return `${marker}${escapeHtml(entry.label)}: ${formatCost(entry)}`;
  });
  const total = rows.length ? `Total: ${formatCost(bucket)}` : "No session cost";
  const pending = bucket.pending ? ["Older sessions are still being added"] : [];
  return [bucket.detailLabel, total, ...rows, ...pending].join("<br/>");
}

export function buildSessionCostChartOption(
  model: SessionCostModel,
  mode: KanbanVelocityMode,
): EChartsOption {
  return {
    animation: false,
    aria: {
      enabled: true,
      label: {
        description: `Session cost by ${model.breakdown}, ${mode}, total ${formatCost(model)}.`,
      },
    },
    grid: { top: 14, right: 12, bottom: 46, left: 60 },
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      confine: true,
      backgroundColor: "var(--bg-panel)",
      borderColor: "var(--border-strong)",
      textStyle: { color: "var(--text-soft)" },
      formatter: (params: unknown) => tooltip(model, params),
    },
    xAxis: {
      type: "category",
      data: model.buckets.map((bucket) => bucket.label),
      axisLabel: {
        interval: 0,
        rotate: mode === "daily" ? 44 : 18,
        hideOverlap: true,
        fontSize: mode === "daily" ? 9 : 10,
        color: AXIS_TEXT_COLOR,
      },
    },
    yAxis: {
      type: "value",
      splitLine: { lineStyle: { color: "var(--border-strong)", opacity: 0.6 } },
      axisLabel: {
        color: AXIS_TEXT_COLOR,
        formatter: (value: number) => AXIS_AMOUNT.format(value),
      },
    },
    // Ids by position keep the stack in legend order when ranks change.
    series: model.legend.map(({ key, label, color }, index) => ({
      id: String(index),
      name: label,
      type: "bar" as const,
      stack: "cost",
      barMaxWidth: mode === "daily" ? 18 : 28,
      itemStyle: { color },
      data: model.buckets.map((bucket) => {
        const value = bucket.entries.find((entry) => entry.key === key)?.known ?? 0;
        return bucket.pending
          ? {
              value,
              itemStyle: {
                color: `${color}40`,
                borderColor: color,
                borderWidth: 1,
                borderType: "dashed" as const,
              },
            }
          : value;
      }),
    })),
  };
}
