import type { EChartsOption } from "echarts";
import { formatMemoryMb, timeLabel, type MemoryHistoryChartModel } from "../domain/memorySparkline";

type Reload = MemoryHistoryChartModel["reloads"][number];

export type MemoryChartTheme = {
  accent: string;
  backend: string;
  text: string;
  muted: string;
  grid: string;
  panel: string;
  border: string;
};

export const DEFAULT_MEMORY_CHART_THEME: MemoryChartTheme = {
  accent: "#3574f0",
  backend: "#adb1b9",
  text: "#c2c5cc",
  muted: "#adb1b9",
  grid: "#4e5157",
  panel: "#2b2d30",
  border: "#4e5157",
};

const AXIS_FONT_SIZE = 11;

function clockTime(atMs: number): string {
  return new Date(atMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Labeled values for the hovered sample; reload lines follow when near. */
function memoryTooltipText(model: MemoryHistoryChartModel, atMs: number): string {
  const index = model.points.findIndex(([at]) => at === atMs);
  if (index < 0) return "";
  const tolerance = (model.end - model.start) / 60;
  const backend = model.backend[index][1];
  const frontend = model.frontend[index][1];
  const lines = [clockTime(atMs)];
  if (backend === null || frontend === null) lines.push("Breakdown unavailable");
  else
    lines.push(
      `Backend: ${formatMemoryMb(backend, model.unit)}`,
      `Frontend: ${formatMemoryMb(frontend, model.unit)}`,
    );
  lines.push(`Total: ${formatMemoryMb(model.points[index][1], model.unit)}`);
  for (const reload of model.reloads) {
    if (Math.abs(reload.atMs - atMs) <= tolerance) lines.push(reloadDescription(reload));
  }
  return lines.join("<br/>");
}

function reloadDescription({ sequence, atMs }: Reload): string {
  return `UI reload ${sequence} — ${new Date(atMs).toLocaleTimeString()}`;
}

export function memoryHistoryAriaLabel(model: MemoryHistoryChartModel | null): string {
  const base =
    "Physical footprint history: Backend and Frontend stacked; older total-only points have no breakdown. Time ago and memory in MB or GB; dashed vertical lines mark UI reloads";
  if (!model?.reloads.length) return base;
  const latest = model.reloads[model.reloads.length - 1];
  return `${base}. ${model.reloads.length} UI reload${model.reloads.length === 1 ? "" : "s"}, latest: ${reloadDescription(latest)}`;
}

/** Pure ECharts option for the Memory details history; the colours arrive resolved. */
export function buildMemoryHistoryChartOption(
  model: MemoryHistoryChartModel | null,
  theme: MemoryChartTheme = DEFAULT_MEMORY_CHART_THEME,
): EChartsOption {
  if (!model) return { animation: false, series: [] };
  const textStyle = { color: theme.text, fontSize: AXIS_FONT_SIZE };
  return {
    animation: false,
    grid: { left: 52, right: 16, top: 12, bottom: 24 },
    tooltip: {
      trigger: "axis",
      confine: true,
      axisPointer: {
        type: "line",
        lineStyle: { color: theme.muted, width: 1, type: "solid" },
      },
      backgroundColor: theme.panel,
      borderColor: theme.border,
      padding: [4, 8],
      textStyle: { color: theme.text, fontSize: AXIS_FONT_SIZE },
      formatter: (params) => {
        const first = Array.isArray(params) ? params[0] : params;
        const value = first?.value as [number, number] | undefined;
        return Array.isArray(value) ? memoryTooltipText(model, value[0]) : "";
      },
    },
    xAxis: {
      type: "value",
      min: model.start,
      max: model.end,
      axisLine: { lineStyle: { color: theme.grid } },
      axisTick: { show: false, customValues: model.xTicks.map(({ at }) => at) },
      splitLine: { show: false },
      axisLabel: {
        ...textStyle,
        customValues: model.xTicks.map(({ at }) => at),
        hideOverlap: true,
        alignMinLabel: "left",
        alignMaxLabel: "right",
        formatter: (at: number) => timeLabel(model.end - at),
      },
    },
    yAxis: {
      type: "value",
      min: model.yMin,
      max: model.yMax,
      interval: model.yInterval,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: theme.grid, opacity: 0.45, width: 1 } },
      axisLabel: { ...textStyle, formatter: (mb: number) => formatMemoryMb(mb, model.unit) },
    },
    series: [
      {
        type: "line",
        name: "Backend",
        stack: "memory",
        data: model.backend,
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: theme.backend, width: 1.5 },
        areaStyle: { color: withAlpha(theme.backend, 0.25) },
      },
      {
        type: "line",
        name: "Frontend",
        stack: "memory",
        data: model.frontend,
        showSymbol: false,
        connectNulls: false,
        lineStyle: { color: theme.accent, width: 1.5 },
        areaStyle: { color: withAlpha(theme.accent, 0.28) },
      },
      {
        type: "line",
        name: "Total only",
        data: model.legacy,
        showSymbol: true,
        symbolSize: 4,
        connectNulls: false,
        lineStyle: { color: theme.muted, width: 1.5, type: "dashed" },
        itemStyle: { color: theme.muted },
        markPoint: {
          silent: true,
          animation: false,
          symbol: "circle",
          symbolSize: 7,
          itemStyle: { color: theme.accent, borderColor: theme.panel, borderWidth: 1.5 },
          label: { show: false },
          data: [{ name: "latest", coord: model.latest }],
        },
        markLine: {
          silent: true,
          animation: false,
          symbol: "none",
          label: { show: false },
          lineStyle: { color: theme.muted, type: "dashed", width: 1, opacity: 0.8 },
          data: model.reloads.map(({ atMs }) => ({ xAxis: atMs })),
        },
      },
    ],
  };
}

/** `#rrggbb` to `rgba(...)`; other colour spellings pass through unchanged. */
function withAlpha(color: string, alpha: number): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
  if (!match) return color;
  const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
