import type { EChartsOption } from "echarts";
import {
  formatCharacterDelta,
  formatCompactCount,
  formatCount,
  formatDelta,
  type ChangeSize,
  type ChangeSizeCounts,
} from "../changeSize";

export type ChangeSizeMetric = "characters" | "lines";

export type ChangeSizeChartTheme = {
  added: string;
  removed: string;
  text: string;
  muted: string;
  grid: string;
  panel: string;
  border: string;
};

export const DEFAULT_CHANGE_SIZE_CHART_THEME: ChangeSizeChartTheme = {
  added: "#89cc8e",
  removed: "#eb938d",
  text: "#c2c5cc",
  muted: "#adb1b9",
  grid: "#4e5157",
  panel: "#2b2d30",
  border: "#4e5157",
};

type Amounts = { files: number; added: number; removed: number };

type ChartRow =
  | (Amounts & {
      kind: "category";
      label: string;
      excluded: boolean;
      languages: Array<Amounts & { language: string }>;
    })
  | { kind: "divider"; label: string };

const ROW_HEIGHT = 22;
const VERTICAL_PADDING = 30;
const LABEL_WIDTH = 190;
const FONT_SIZE = 11;
const DIVIDER_LABEL = "Not in total";

function amounts(counts: ChangeSizeCounts, metric: ChangeSizeMetric): Amounts {
  return metric === "characters"
    ? { files: counts.files, added: counts.charsAdded, removed: counts.charsRemoved }
    : { files: counts.files, added: counts.linesAdded, removed: counts.linesRemoved };
}

function formatAmount(value: number, metric: ChangeSizeMetric): string {
  return metric === "characters" ? formatCompactCount(value) : formatCount(value);
}

function unit(metric: ChangeSizeMetric) {
  return metric === "characters" ? "chars" : "lines";
}

function escapeHtml(text: string) {
  return text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );
}

export function changeSizeChartRows(size: ChangeSize, metric: ChangeSizeMetric): ChartRow[] {
  const row = (category: ChangeSize["categories"][number]): ChartRow => {
    const single = category.languages.length === 1 ? category.languages[0].language : null;
    return {
      kind: "category",
      label: `${category.label}${single ? ` · ${single}` : ""} (${formatCount(category.files)})`,
      excluded: !category.headline,
      ...amounts(category, metric),
      languages: category.languages.map((language) => ({
        language: language.language,
        ...amounts(language, metric),
      })),
    };
  };
  const headline = size.categories.filter((category) => category.headline).map(row);
  const excluded = size.categories.filter((category) => !category.headline).map(row);
  return excluded.length
    ? [...headline, { kind: "divider", label: DIVIDER_LABEL }, ...excluded]
    : headline;
}

export function changeSizeChartHeight(rowCount: number): number {
  return rowCount * ROW_HEIGHT + VERTICAL_PADDING;
}

export function changeSizeTotalText(size: ChangeSize, metric: ChangeSizeMetric): string {
  const total = size.totals.headline;
  const delta =
    metric === "characters"
      ? formatCharacterDelta(total)
      : formatDelta(total.linesAdded, total.linesRemoved);
  return `Total · ${formatCount(total.files)} ${total.files === 1 ? "file" : "files"} · ${delta} ${unit(metric)}`;
}

export function changeSizeChartLabel(
  caption: string,
  size: ChangeSize,
  metric: ChangeSizeMetric,
): string {
  const rows = changeSizeChartRows(size, metric).flatMap((row) =>
    row.kind === "divider"
      ? [`${row.label}:`]
      : [`${row.label} +${formatAmount(row.added, metric)} −${formatAmount(row.removed, metric)}`],
  );
  return `${caption}, ${unit(metric)} added and removed by category: ${rows.join("; ")}. ${changeSizeTotalText(size, metric)}.`;
}

function tooltipText(row: ChartRow, metric: ChangeSizeMetric): string {
  if (row.kind === "divider") return "";
  const lines = [
    `<strong>${escapeHtml(row.label)}</strong>`,
    `Added: +${formatAmount(row.added, metric)} ${unit(metric)}`,
    `Removed: −${formatAmount(row.removed, metric)} ${unit(metric)}`,
  ];
  if (row.excluded) lines.push("Not in total");
  if (row.languages.length > 1)
    for (const language of row.languages)
      lines.push(
        `${escapeHtml(language.language)} (${formatCount(language.files)}): +${formatAmount(language.added, metric)} / −${formatAmount(language.removed, metric)}`,
      );
  return lines.join("<br/>");
}

export function buildChangeSizeChartOption(
  size: ChangeSize,
  metric: ChangeSizeMetric,
  theme: ChangeSizeChartTheme = DEFAULT_CHANGE_SIZE_CHART_THEME,
): EChartsOption {
  const rows = changeSizeChartRows(size, metric);
  const largest = Math.max(
    1,
    ...rows.map((row) => (row.kind === "divider" ? 0 : Math.max(row.added, row.removed))),
  );
  const limit = largest * 1.35;
  const value = (pick: (row: Extract<ChartRow, { kind: "category" }>) => number) =>
    rows.map((row) => (row.kind === "divider" ? null : pick(row)));
  const barLabel = (sign: "+" | "−") => ({
    show: true,
    position: sign === "+" ? ("right" as const) : ("left" as const),
    color: theme.text,
    fontSize: FONT_SIZE - 1,
    formatter: ({ value }: { value?: unknown }) =>
      typeof value === "number" && value !== 0
        ? `${sign}${formatAmount(Math.abs(value), metric)}`
        : "",
  });
  return {
    animation: false,
    grid: {
      left: 4,
      right: 4,
      top: 4,
      bottom: 4,
      outerBoundsMode: "same",
      outerBoundsContain: "axisLabel",
    },
    tooltip: {
      trigger: "axis",
      confine: true,
      axisPointer: { type: "shadow" },
      backgroundColor: theme.panel,
      borderColor: theme.border,
      padding: [4, 8],
      textStyle: { color: theme.text, fontSize: FONT_SIZE },
      formatter: (params) => {
        const first = Array.isArray(params) ? params[0] : params;
        const row = rows[first?.dataIndex ?? -1];
        return row ? tooltipText(row, metric) : "";
      },
    },
    xAxis: {
      type: "value",
      min: -limit,
      max: limit,
      splitNumber: 4,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: theme.grid, opacity: 0.6 } },
      axisLabel: {
        color: theme.muted,
        fontSize: FONT_SIZE - 1,
        hideOverlap: true,
        showMinLabel: false,
        showMaxLabel: false,
        formatter: (amount: number) => formatAmount(Math.abs(amount), metric),
      },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: rows.map((row) => row.label),
      axisLine: { show: true, onZero: false, lineStyle: { color: theme.grid } },
      axisTick: { show: false },
      axisLabel: {
        color: theme.text,
        fontSize: FONT_SIZE,
        width: LABEL_WIDTH,
        overflow: "truncate",
        formatter: (label: string, index: number) =>
          rows[index]?.kind === "divider"
            ? `{divider|${label}}`
            : rows[index]?.kind === "category" && rows[index].excluded
              ? `{muted|${label}}`
              : label,
        rich: {
          divider: { color: theme.muted, fontSize: FONT_SIZE, fontWeight: 600 },
          muted: { color: theme.muted, fontSize: FONT_SIZE },
        },
      },
    },
    series: [
      {
        name: "Added",
        type: "bar",
        stack: "size",
        barWidth: 12,
        itemStyle: { color: theme.added },
        label: barLabel("+"),
        data: value((row) => row.added),
        markLine: {
          data: [{ xAxis: 0 }],
          symbol: "none",
          silent: true,
          label: { show: false },
          lineStyle: { color: theme.muted, type: "solid", width: 2 },
        },
      },
      {
        name: "Removed",
        type: "bar",
        stack: "size",
        barWidth: 12,
        itemStyle: { color: theme.removed },
        label: barLabel("−"),
        data: value((row) => -row.removed),
      },
    ],
  };
}
