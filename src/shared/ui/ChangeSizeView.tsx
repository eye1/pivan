import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart } from "echarts/charts";
import { GridComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import { init, use as registerEchartsModules, type ECharts } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { changeSizeNote, type ChangeSizeBreakdown } from "../changeSize";
import { ChangeSizeTable } from "./ChangeSizeTable";
import {
  CHANGE_SIZE_CHART_GRID_TOP,
  CHANGE_SIZE_CHART_ROW_HEIGHT,
  DEFAULT_CHANGE_SIZE_CHART_THEME,
  buildChangeSizeChartOption,
  changeSizeChartHeight,
  changeSizeChartLabel,
  changeSizeChartRows,
  changeSizeTotalText,
  type ChangeSizeChartTheme,
  type ChangeSizeMetric,
} from "./changeSizeChartOption";

registerEchartsModules([BarChart, GridComponent, MarkLineComponent, SVGRenderer, TooltipComponent]);

type ChangeSizeViewMode = ChangeSizeMetric | "table";

const VIEWS: Array<{ id: ChangeSizeViewMode; label: string }> = [
  { id: "characters", label: "Characters" },
  { id: "lines", label: "Lines" },
  { id: "table", label: "Table" },
];

const CHART_LABEL_CLASS = {
  category: "change-size-chart-label-category",
  divider: "change-size-chart-label-divider",
  language: "change-size-chart-label-language",
} as const;

function cssColor(style: CSSStyleDeclaration, name: string, fallback: string): string {
  return style.getPropertyValue(name).trim() || fallback;
}

function resolveTheme(container: HTMLElement): ChangeSizeChartTheme {
  const style = getComputedStyle(container);
  const fallback = DEFAULT_CHANGE_SIZE_CHART_THEME;
  return {
    added: cssColor(style, "--success-fg", fallback.added),
    removed: cssColor(style, "--danger-fg", fallback.removed),
    text: cssColor(style, "--text-soft", fallback.text),
    muted: cssColor(style, "--text-muted", fallback.muted),
    grid: cssColor(style, "--border-strong", fallback.grid),
    panel: cssColor(style, "--bg-panel", fallback.panel),
    border: cssColor(style, "--border-strong", fallback.border),
  };
}

function ChangeSizeChart({
  size,
  metric,
  caption,
  expandedCategories,
  onToggleCategory,
}: {
  size: ChangeSizeBreakdown;
  metric: ChangeSizeMetric;
  caption: string;
  expandedCategories: ReadonlySet<string>;
  onToggleCategory: (id: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const themeRef = useRef(DEFAULT_CHANGE_SIZE_CHART_THEME);
  const rows = useMemo(
    () => changeSizeChartRows(size, metric, expandedCategories),
    [size, metric, expandedCategories],
  );
  const height = changeSizeChartHeight(rows.length);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    themeRef.current = resolveTheme(container);
    const chart = init(container, undefined, { renderer: "svg" });
    chartRef.current = chart;
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            chart.resize();
            chart.getZr().refreshImmediately();
          });
    observer?.observe(container);
    return () => {
      observer?.disconnect();
      chart.dispose();
      if (chartRef.current === chart) chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.resize();
    chart.setOption(buildChangeSizeChartOption(rows, metric, themeRef.current), true);
  }, [rows, metric]);

  return (
    <div className="change-size-chart-layout">
      <div
        className="change-size-chart-labels"
        style={{
          paddingTop: CHANGE_SIZE_CHART_GRID_TOP,
          gridAutoRows: CHANGE_SIZE_CHART_ROW_HEIGHT,
        }}
      >
        {rows.map((row) => {
          const muted = row.kind === "divider" || row.excluded;
          return (
            <div
              key={row.key}
              className={`change-size-chart-label ${CHART_LABEL_CLASS[row.kind]}${muted ? " muted" : ""}`}
            >
              {row.kind === "category" && row.expandable ? (
                <button
                  type="button"
                  className="change-size-category-toggle"
                  aria-expanded={expandedCategories.has(row.id)}
                  title={row.label}
                  onClick={() => onToggleCategory(row.id)}
                >
                  <span>{row.label}</span>
                </button>
              ) : (
                <span aria-hidden="true" title={row.label}>
                  {row.label}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div
        ref={containerRef}
        className="change-size-chart"
        style={{ height }}
        role="img"
        aria-label={changeSizeChartLabel(caption, size, metric, rows)}
      />
    </div>
  );
}

export function ChangeSizeView({ size, caption }: { size: ChangeSizeBreakdown; caption: string }) {
  const [view, setView] = useState<ChangeSizeViewMode>("characters");
  const [expandedCategories, setExpandedCategories] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const note = useMemo(() => changeSizeNote(size), [size]);
  const toggleCategory = (id: string) => {
    setExpandedCategories((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  if (size.totals.all.files === 0) {
    return (
      <div className="change-size">
        <p className="change-size-note">No changes.</p>
      </div>
    );
  }
  return (
    <div className="change-size change-size-view">
      <div className="change-size-switch" role="group" aria-label={`${caption} view`}>
        {VIEWS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            className={view === id ? "active" : ""}
            aria-pressed={view === id}
            onClick={() => setView(id)}
          >
            {label}
          </button>
        ))}
      </div>
      {view === "table" ? (
        <ChangeSizeTable
          size={size}
          caption={caption}
          expandedCategories={expandedCategories}
          onToggleCategory={toggleCategory}
        />
      ) : (
        <>
          <ChangeSizeChart
            size={size}
            metric={view}
            caption={caption}
            expandedCategories={expandedCategories}
            onToggleCategory={toggleCategory}
          />
          <p className="change-size-total-line">{changeSizeTotalText(size, view)}</p>
          {note && <p className="change-size-note">{note}</p>}
        </>
      )}
    </div>
  );
}
