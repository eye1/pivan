import { useEffect, useRef } from "react";
import { LineChart } from "echarts/charts";
import {
  GridComponent,
  MarkLineComponent,
  MarkPointComponent,
  TooltipComponent,
} from "echarts/components";
import { init, use as registerEchartsModules, type ECharts } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import type { MemoryTrendState } from "../../../shared/diagnostics/memoryTrend";
import { memoryHistoryChartModel } from "../domain/memorySparkline";
import {
  DEFAULT_MEMORY_CHART_THEME,
  buildMemoryHistoryChartOption,
  memoryHistoryAriaLabel,
  type MemoryChartTheme,
} from "./memoryHistoryChartOption";

registerEchartsModules([
  GridComponent,
  LineChart,
  MarkLineComponent,
  MarkPointComponent,
  SVGRenderer,
  TooltipComponent,
]);

const MINUTE_MS = 60_000;

function cssColor(style: CSSStyleDeclaration, name: string, fallback: string): string {
  return style.getPropertyValue(name).trim() || fallback;
}

/** The dialog's theme variables, resolved once because ECharts cannot take `var()` everywhere. */
function resolveTheme(container: HTMLElement): MemoryChartTheme {
  const style = getComputedStyle(container);
  const fallback = DEFAULT_MEMORY_CHART_THEME;
  return {
    accent: cssColor(style, "--accent", fallback.accent),
    backend: cssColor(style, "--text-soft", fallback.backend),
    text: cssColor(style, "--text-soft", fallback.text),
    muted: cssColor(style, "--text-muted", fallback.muted),
    grid: cssColor(style, "--border-strong", fallback.grid),
    panel: cssColor(style, "--bg-panel", fallback.panel),
    border: cssColor(style, "--border-strong", fallback.border),
  };
}

/**
 * ECharts view of the six-hour footprint history. The one-second clock re-renders the
 * parent, but the chart is only redrawn when a sample, a reload or the minute changes.
 */
export function MemoryHistoryChart({
  samples,
  reloads,
  now,
}: {
  samples: Readonly<MemoryTrendState["samples"]>;
  reloads: ReadonlyArray<{ sequence: number; atMs: number }>;
  now: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<ECharts | null>(null);
  const themeRef = useRef(DEFAULT_MEMORY_CHART_THEME);

  const model = memoryHistoryChartModel(samples, now, reloads);
  const modelRef = useRef(model);
  const lastReload = reloads[reloads.length - 1];
  const signature = [
    Math.floor(now / MINUTE_MS),
    model?.points.length ?? 0,
    model?.latest.join(",") ?? "",
    model?.backend.map((point, index) => `${point[1]}:${model.frontend[index][1]}`).join(",") ?? "",
    model?.reloads.length ?? 0,
    lastReload?.sequence ?? 0,
  ].join("|");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    themeRef.current = resolveTheme(container);
    const chart = init(container, undefined, { renderer: "svg" });
    chartRef.current = chart;
    const resize = () => chart.resize();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(resize);
      observer.observe(container);
    }
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      chart.dispose();
      if (chartRef.current === chart) chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    modelRef.current = model;
  });

  useEffect(() => {
    // `signature` is the redraw key; the model is read from the latest render.
    chartRef.current?.setOption(
      buildMemoryHistoryChartOption(modelRef.current, themeRef.current),
      true,
    );
  }, [signature]);

  return (
    <div
      ref={containerRef}
      className="memory-history-chart"
      role="img"
      aria-label={memoryHistoryAriaLabel(model)}
    />
  );
}
