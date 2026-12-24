import type { EChartsOption } from "echarts";
import type { KanbanCompletionBreakdown } from "./kanbanCompletionBreakdown";

export function formatCompletionShare(count: number, total: number): string {
  const percent = total ? (count / total) * 100 : 0;
  return percent > 0 && percent < 1 ? "<1%" : `${Math.round(percent)}%`;
}

export function buildCompletionBreakdownChart(model: KanbanCompletionBreakdown): EChartsOption {
  const { legend, total } = model;
  return {
    animation: false,
    tooltip: {
      trigger: "item",
      confine: true,
      enterable: true,
      backgroundColor: "var(--bg-surface)",
      borderColor: "var(--border-subtle)",
      textStyle: { color: "var(--text-main)" },
      extraCssText:
        "max-width: min(320px, 70vw); max-height: 100%; overflow: auto; white-space: normal; overflow-wrap: anywhere;",
      formatter: (params) => {
        if (Array.isArray(params)) return "";
        const slice = legend[params.dataIndex];
        if (!slice) return "";
        const { label, count, members } = slice;
        const summary = `${escapeHtml(label)}: ${count} (${escapeHtml(formatCompletionShare(count, total))})`;
        const breakdown = members?.map((member) => `${escapeHtml(member.label)}: ${member.count}`);
        return breakdown ? [summary, ...breakdown].join("<br/>") : summary;
      },
    },
    series: [
      {
        type: "pie",
        radius: "94%",
        label: { show: false },
        labelLine: { show: false },
        itemStyle: { borderWidth: 1.5, borderColor: "#303946" },
        emphasis: { scale: false },
        data: legend.map(({ id, label, count, color }) => ({
          id,
          name: label,
          value: count,
          itemStyle: { color },
        })),
      },
    ],
  };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
