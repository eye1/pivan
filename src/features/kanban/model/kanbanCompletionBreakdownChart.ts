import type { EChartsOption } from "echarts";
import type { BreakdownSegment, KanbanCompletionBreakdown } from "./kanbanCompletionBreakdown";
import type { KanbanVelocityMode } from "./kanbanVelocity";

export function buildCompletionBreakdownChart(
  model: KanbanCompletionBreakdown,
  mode: KanbanVelocityMode,
): EChartsOption {
  const textColor = "var(--text-soft)";
  return {
    animation: false,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow" },
      confine: true,
      enterable: true,
      extraCssText:
        "max-width: min(440px, 85%); max-height: 80%; overflow: auto; white-space: normal; overflow-wrap: anywhere;",
      formatter: (params) => {
        const first = Array.isArray(params) ? params[0] : params;
        const bucket = model.buckets[first?.dataIndex];
        if (!bucket) return "";
        return [
          `<strong>${escapeHtml(bucket.detailLabel)}</strong>`,
          ...bucket.segments.map((segment) => formatTooltipSegment(segment)),
          bucket.total ? `Completed: ${bucket.total}` : "No completed tasks",
        ].join("<br/>");
      },
    },
    grid: { top: 24, right: 12, bottom: 46, left: 36 },
    xAxis: {
      type: "category",
      data: model.buckets.map(({ label }) => label),
      axisLabel: {
        interval: 0,
        rotate: mode === "daily" ? 44 : 18,
        hideOverlap: true,
        fontSize: mode === "daily" ? 9 : 10,
        color: textColor,
      },
    },
    yAxis: {
      type: "value",
      name: "Completed",
      minInterval: 1,
      nameTextStyle: { color: textColor },
      axisLabel: { color: textColor },
    },
    dataZoom: [
      { type: "inside", filterMode: "none", zoomOnMouseWheel: "ctrl", moveOnMouseWheel: false },
    ],
    series: model.legend.map(({ id, label, color }) => ({
      id,
      name: label,
      type: "bar",
      stack: "completed",
      barMaxWidth: mode === "daily" ? 18 : 28,
      itemStyle: { color },
      emphasis: { focus: "series" },
      data: model.buckets.map(
        ({ segments }) => segments.find((segment) => segment.id === id)?.count ?? 0,
      ),
    })),
  };
}

function formatTooltipSegment({ label, count, members, color }: BreakdownSegment): string {
  const marker = `<span style="display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px;background:${color}"></span>`;
  const breakdown = members
    ?.map((member) => `${escapeHtml(member.label)}: ${member.count}`)
    .join(", ");
  return `${marker}${escapeHtml(label)}: ${count}${breakdown ? ` (${breakdown})` : ""}`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
