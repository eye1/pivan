import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart } from "echarts/charts";
import { GridComponent, MarkLineComponent, TooltipComponent } from "echarts/components";
import { init, use as registerEchartsModules, type ECharts } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import { changeSizeNote, type ChangeSize } from "../changeSize";
import { ChangeSizeTable } from "./ChangeSizeTable";
import {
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
}: {
  size: ChangeSize;
  metric: ChangeSizeMetric;
  caption: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const themeRef = useRef(DEFAULT_CHANGE_SIZE_CHART_THEME);
  const height = changeSizeChartHeight(changeSizeChartRows(size, metric).length);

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
    chart.setOption(buildChangeSizeChartOption(size, metric, themeRef.current), true);
  }, [size, metric]);

  return (
    <div
      ref={containerRef}
      className="change-size-chart"
      style={{ height }}
      role="img"
      aria-label={changeSizeChartLabel(caption, size, metric)}
    />
  );
}

export function ChangeSizeView({ size, caption }: { size: ChangeSize; caption: string }) {
  const [view, setView] = useState<ChangeSizeViewMode>("characters");
  const note = useMemo(() => changeSizeNote(size), [size]);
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
        <ChangeSizeTable size={size} caption={caption} />
      ) : (
        <>
          <ChangeSizeChart size={size} metric={view} caption={caption} />
          <p className="change-size-total-line">{changeSizeTotalText(size, view)}</p>
          <p className="change-size-note">{note}</p>
        </>
      )}
    </div>
  );
}
