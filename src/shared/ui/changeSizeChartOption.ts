import type { EChartsOption } from "echarts";
import {
  formatCharacterDelta,
  formatCompactCount,
  formatCount,
  formatDelta,
  type ChangeSizeBreakdown,
  type ChangeSizeCounts,
  type ChangeSizeMetric,
} from "../changeSize";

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

type Amounts = { added: number; removed: number; files: number; title: string };

type ChartRow =
  | (Amounts & {
      kind: "category";
      key: string;
      id: string;
      label: string;
      excluded: boolean;
      expandable: boolean;
    })
  | (Amounts & { kind: "language"; key: string; label: string; excluded: boolean })
  | { kind: "divider"; key: string; label: string };

export const CHANGE_SIZE_CHART_ROW_HEIGHT = 26;
export const CHANGE_SIZE_CHART_COMPACT_ROW_HEIGHT = 39;
export const CHANGE_SIZE_CHART_GRID_TOP = 4;
const AXIS_NUMBER_SPACE = 26;
const AXIS_SPLITS = 4;
const FONT_SIZE = 11;
const DIVIDER_LABEL = "Not in total";

function amounts(counts: ChangeSizeCounts, metric: ChangeSizeMetric) {
  return metric === "characters"
    ? { added: counts.charsAdded, removed: counts.charsRemoved }
    : { added: counts.linesAdded, removed: counts.linesRemoved };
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

export function changeSizeChartRows(
  size: ChangeSizeBreakdown,
  metric: ChangeSizeMetric,
  expandedCategories?: ReadonlySet<string>,
): ChartRow[] {
  const rowsForCategory = (category: ChangeSizeBreakdown["categories"][number]): ChartRow[] => {
    const single = category.languages.length === 1 ? category.languages[0].language : null;
    const expandable = category.languages.length > 1;
    const excluded = !category.headline;
    const rows: ChartRow[] = [
      {
        kind: "category",
        key: `category:${category.id}`,
        id: category.id,
        label: `${category.label}${single ? ` · ${single}` : ""} (${formatCount(category.files)})`,
        title: `${category.label}${single ? ` · ${single}` : ""}`,
        files: category.files,
        excluded,
        expandable,
        ...amounts(category, metric),
      },
    ];
    if (expandable && expandedCategories?.has(category.id)) {
      for (const language of category.languages) {
        rows.push({
          kind: "language",
          key: `language:${category.id}:${language.language}`,
          label: `${language.language} (${formatCount(language.files)})`,
          title: language.language,
          files: language.files,
          excluded,
          ...amounts(language, metric),
        });
      }
    }
    return rows;
  };
  const headline = size.categories.filter((category) => category.headline).flatMap(rowsForCategory);
  const excluded = size.categories
    .filter((category) => !category.headline)
    .flatMap(rowsForCategory);
  return excluded.length
    ? [...headline, { kind: "divider", key: "divider", label: DIVIDER_LABEL }, ...excluded]
    : headline;
}

function changeSizeChartAxis(
  rows: readonly ChartRow[],
  metric: ChangeSizeMetric,
  plotWidth: number,
) {
  const largest = Math.max(
    1,
    ...rows.map((row) => (row.kind === "divider" ? 0 : Math.max(row.added, row.removed))),
  );
  const labelWidth = formatAmount(largest, metric).length * 6;
  const labelInset = 12 + labelWidth;
  const showAxisNumbers = plotWidth - 2 * labelInset >= AXIS_SPLITS * (labelWidth + 8);
  return { largest, labelInset, showAxisNumbers, bottom: showAxisNumbers ? AXIS_NUMBER_SPACE : 0 };
}

export function changeSizeChartHeight(
  rows: readonly ChartRow[],
  metric: ChangeSizeMetric,
  plotWidth: number,
  rowHeight = CHANGE_SIZE_CHART_ROW_HEIGHT,
): number {
  const { bottom } = changeSizeChartAxis(rows, metric, plotWidth);
  return rows.length * rowHeight + CHANGE_SIZE_CHART_GRID_TOP + bottom;
}

function changeSizeTotalText(size: ChangeSizeBreakdown, metric: ChangeSizeMetric): string {
  const total = size.totals.headline;
  const delta =
    metric === "characters"
      ? formatCharacterDelta(total)
      : formatDelta(total.linesAdded, total.linesRemoved);
  return `Total · ${formatCount(total.files)} ${total.files === 1 ? "file" : "files"} · ${delta} ${unit(metric)}`;
}

export function changeSizeChartLabel(
  caption: string,
  size: ChangeSizeBreakdown,
  metric: ChangeSizeMetric,
  rows: readonly ChartRow[],
): string {
  const summary = rows.map((row) =>
    row.kind === "divider"
      ? `${row.label}:`
      : `${row.label} +${formatAmount(row.added, metric)} −${formatAmount(row.removed, metric)}`,
  );
  return `${caption}, ${unit(metric)} added and removed by category: ${summary.join("; ")}. ${changeSizeTotalText(size, metric)}.`;
}

function tooltipText(row: ChartRow, metric: ChangeSizeMetric): string {
  if (row.kind === "divider") return "";
  const lines = [
    `<strong>${escapeHtml(row.title)}</strong>`,
    `Files changed: ${formatCount(row.files)}`,
    `Added: +${formatAmount(row.added, metric)} ${unit(metric)}`,
    `Removed: −${formatAmount(row.removed, metric)} ${unit(metric)}`,
  ];
  if (row.excluded) lines.push("Not in total");
  return lines.join("<br/>");
}

export function buildChangeSizeChartOption(
  rows: readonly ChartRow[],
  metric: ChangeSizeMetric,
  theme: ChangeSizeChartTheme = DEFAULT_CHANGE_SIZE_CHART_THEME,
  plotWidth = Infinity,
): EChartsOption {
  const { largest, labelInset, showAxisNumbers, bottom } = changeSizeChartAxis(
    rows,
    metric,
    plotWidth,
  );
  const value = (pick: (row: Amounts) => number) =>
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
      left: labelInset,
      right: labelInset,
      top: CHANGE_SIZE_CHART_GRID_TOP,
      bottom,
      outerBoundsMode: "none",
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
      min: -largest,
      max: largest,
      splitNumber: AXIS_SPLITS,
      axisLine: { show: false },
      axisTick: { show: false },
      splitLine: { lineStyle: { color: theme.grid, opacity: 0.6 } },
      axisLabel: {
        show: showAxisNumbers,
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
      axisLabel: { show: false },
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
