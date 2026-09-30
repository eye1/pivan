import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart, LineChart } from "echarts/charts";
import {
  AriaComponent,
  DataZoomComponent,
  GridComponent,
  TooltipComponent,
} from "echarts/components";
import { init, use as registerEchartsModules, type ECharts } from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import type { WorkspaceSummary } from "../../../types";
import {
  deriveKanbanVelocity,
  describeVelocityBucket,
  formatExecutionTimeDuration,
  type KanbanVelocityLegendEntry,
  type KanbanVelocityMode,
} from "../model/kanbanVelocity";
import { buildKanbanVelocityChartOption } from "../model/kanbanVelocityChart";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";

type KanbanVelocityDialogProps = {
  workspace: WorkspaceSummary | null;
  onClose: () => void;
};

type ChartZoomRange = {
  mode: KanbanVelocityMode;
  periodOffset: number;
  startValue: number;
  endValue: number;
};

const PERIOD_DAYS: Record<KanbanVelocityMode, number> = {
  daily: 30,
  weekly: 12 * 7,
};

registerEchartsModules([
  AriaComponent,
  BarChart,
  LineChart,
  SVGRenderer,
  DataZoomComponent,
  GridComponent,
  TooltipComponent,
]);

export function KanbanVelocityDialog({ workspace, onClose }: KanbanVelocityDialogProps) {
  const [mode, setMode] = useState<KanbanVelocityMode>("daily");
  const [periodOffsets, setPeriodOffsets] = useState<Record<KanbanVelocityMode, number>>({
    daily: 0,
    weekly: 0,
  });
  const periodOffset = periodOffsets[mode];
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<ECharts | null>(null);
  const latestZoomRangeRef = useRef<ChartZoomRange | null>(null);
  const chartStateRef = useRef({ mode, periodOffset, bucketCount: 0 });
  useModalEscapeClose(onClose);
  const selectedPeriodAnchor = useMemo(
    () => getVelocityPeriodAnchor(mode, periodOffset),
    [mode, periodOffset],
  );
  const model = useMemo(
    () => deriveKanbanVelocity(workspace, mode, selectedPeriodAnchor),
    [workspace, mode, selectedPeriodAnchor],
  );
  const chartOption = useMemo(() => buildKanbanVelocityChartOption(model), [model]);
  const latestBucket = model.buckets[model.buckets.length - 1];
  const rangeExecutionTime = formatVelocityRangeExecutionTime(model.executionTime);
  const periodSummaryLabel = formatSelectedPeriodSummary(
    mode,
    periodOffset,
    model.period.detailLabel,
  );
  const showPreviousPeriod = () => {
    setPeriodOffsets((current) => ({ ...current, [mode]: current[mode] + 1 }));
  };
  const showNextPeriod = () => {
    setPeriodOffsets((current) => ({ ...current, [mode]: Math.max(0, current[mode] - 1) }));
  };

  useEffect(() => {
    chartStateRef.current = { mode, periodOffset, bucketCount: model.buckets.length };
  }, [mode, periodOffset, model.buckets.length]);

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return undefined;

    const chart = init(container, undefined, { renderer: "svg" });
    chartInstanceRef.current = chart;

    const handleDataZoom = () => {
      latestZoomRangeRef.current = readChartZoomRange(chart, chartStateRef.current);
    };
    chart.on("dataZoom", handleDataZoom);

    const resize = () => chart.resize();
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(container);
    }
    window.addEventListener("resize", resize);
    resize();

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", resize);
      chart.off("dataZoom", handleDataZoom);
      chart.dispose();
      if (chartInstanceRef.current === chart) {
        chartInstanceRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    latestZoomRangeRef.current = null;
  }, [mode, periodOffset]);

  useEffect(() => {
    const chart = chartInstanceRef.current;
    if (!chart) return;

    chart.setOption(chartOption, true);
    const restoredRange = clampChartZoomRange(
      latestZoomRangeRef.current,
      mode,
      periodOffset,
      model.buckets.length,
    );
    if (restoredRange) {
      chart.dispatchAction({ type: "dataZoom", ...restoredRange });
    }
    chart.resize();
  }, [chartOption, mode, periodOffset, model.buckets.length]);

  return (
    <div className="modal-backdrop kanban-velocity-backdrop" onClick={onClose} role="presentation">
      <section
        className="modal-card kanban-velocity-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kanban-velocity-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="kanban-velocity-header">
          <div>
            <p className="kanban-velocity-eyebrow">Kanban analytics</p>
            <h2 id="kanban-velocity-title">Velocity + Median Execution time</h2>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close Velocity + Median Execution time"
          >
            ×
          </button>
        </header>

        <div
          className="kanban-velocity-body"
          role="region"
          aria-label="Velocity chart details"
          tabIndex={0}
        >
          <div className="kanban-velocity-controls-row">
            <div className="kanban-velocity-controls" role="group" aria-label="Velocity range">
              <button
                type="button"
                className={mode === "daily" ? "active" : ""}
                aria-pressed={mode === "daily"}
                onClick={() => setMode("daily")}
              >
                Daily
              </button>
              <button
                type="button"
                className={mode === "weekly" ? "active" : ""}
                aria-pressed={mode === "weekly"}
                onClick={() => setMode("weekly")}
              >
                Weekly
              </button>
            </div>
            <div
              className="kanban-velocity-period-controls"
              role="group"
              aria-label={`${mode === "daily" ? "Daily" : "Weekly"} period navigation`}
            >
              <button
                type="button"
                onClick={showPreviousPeriod}
                aria-label={`Previous ${mode} period`}
              >
                ← Previous period
              </button>
              <button
                type="button"
                onClick={showNextPeriod}
                disabled={periodOffset === 0}
                aria-disabled={periodOffset === 0}
                aria-label={`Next ${mode} period`}
              >
                Next period →
              </button>
            </div>
          </div>

          <div className="kanban-velocity-summary" aria-live="polite">
            <span className="kanban-velocity-summary-completions">
              <strong>{model.grandTotal}</strong> completed{" "}
              {model.grandTotal === 1 ? "task" : "tasks"}
            </span>
            <span className="kanban-velocity-summary-period">{periodSummaryLabel}</span>
            <span className="kanban-velocity-summary-execution-time">{rangeExecutionTime}</span>
          </div>

          {model.grandTotal === 0 ? (
            <div className="kanban-velocity-empty" role="status">
              No completed tasks with dated completion evidence were found in this {mode} range.
            </div>
          ) : null}

          {model.grandTotal > 0 && model.executionTime.includedCount === 0 ? (
            <div className="kanban-velocity-empty" role="status">
              No eligible execution-time tickets were found for the completed tasks in this {mode}{" "}
              range. Completion bars remain visible, but median markers are omitted.
            </div>
          ) : null}

          <div className="kanban-velocity-chart" aria-label="Velocity chart">
            <div
              ref={chartContainerRef}
              className="kanban-velocity-echarts"
              role="img"
              aria-label="Velocity completion and median execution time chart"
              data-velocity-mode={mode}
              data-latest-bucket-key={latestBucket?.key ?? ""}
              data-latest-bucket-label={latestBucket?.label ?? ""}
              data-period-start={model.period.startKey}
              data-period-end={model.period.endKey}
              data-period-label={model.period.detailLabel}
              data-period-offset={periodOffset}
              data-execution-time-samples={model.executionTime.includedCount}
              data-execution-time-excluded={model.executionTime.excludedCount}
            />
          </div>

          <div className="kanban-velocity-accessible-buckets" aria-label="Velocity bucket details">
            {model.buckets.map((bucket) => (
              <button
                type="button"
                className="kanban-velocity-bucket-detail"
                key={bucket.key}
                aria-label={describeVelocityBucket(bucket)}
              >
                {describeVelocityBucket(bucket)}
              </button>
            ))}
          </div>

          <div className="kanban-velocity-legend" aria-label="Epic legend">
            {model.legend.map((entry: KanbanVelocityLegendEntry) => {
              const detailLabel = formatVelocityLegendDetail(entry);
              return (
                <div
                  className="kanban-velocity-legend-item"
                  key={entry.epicId}
                  tabIndex={0}
                  title={detailLabel}
                  aria-label={detailLabel}
                >
                  <span className="kanban-velocity-swatch" style={{ background: entry.color }} />
                  <span>{entry.epicLabel}</span>
                  <strong>{entry.total}</strong>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}

function readChartZoomRange(
  chart: ECharts,
  state: { mode: KanbanVelocityMode; periodOffset: number; bucketCount: number },
): ChartZoomRange | null {
  if (state.bucketCount <= 0) return null;
  const option = chart.getOption() as { dataZoom?: unknown };
  const zooms = Array.isArray(option.dataZoom) ? option.dataZoom : [option.dataZoom];
  for (const zoom of zooms) {
    const candidate = zoom as { startValue?: unknown; endValue?: unknown } | undefined;
    const startValue = Number(candidate?.startValue);
    const endValue = Number(candidate?.endValue);
    if (Number.isFinite(startValue) && Number.isFinite(endValue)) {
      return { mode: state.mode, periodOffset: state.periodOffset, startValue, endValue };
    }
  }
  return null;
}

function clampChartZoomRange(
  range: ChartZoomRange | null,
  mode: KanbanVelocityMode,
  periodOffset: number,
  bucketCount: number,
): { startValue: number; endValue: number } | null {
  if (!range || range.mode !== mode || range.periodOffset !== periodOffset || bucketCount <= 0) {
    return null;
  }

  const maxIndex = bucketCount - 1;
  const rawStart = Math.round(Math.min(range.startValue, range.endValue));
  const rawEnd = Math.round(Math.max(range.startValue, range.endValue));
  const width = Math.max(0, rawEnd - rawStart);
  let startValue = Math.min(Math.max(rawStart, 0), maxIndex);
  let endValue = Math.min(Math.max(rawEnd, 0), maxIndex);

  if (rawEnd > maxIndex) {
    endValue = maxIndex;
    startValue = Math.max(0, endValue - width);
  } else if (rawStart < 0) {
    startValue = 0;
    endValue = Math.min(maxIndex, startValue + width);
  }

  return { startValue, endValue };
}

function getVelocityPeriodAnchor(mode: KanbanVelocityMode, offset: number): Date {
  const boundedOffset = Math.max(0, Math.floor(offset));
  if (boundedOffset === 0) return new Date();

  const shifted = addDays(new Date(), -PERIOD_DAYS[mode] * boundedOffset);
  return mode === "weekly" ? endOfWeek(shifted) : endOfDay(shifted);
}

function addDays(value: Date, days: number): Date {
  return new Date(
    value.getFullYear(),
    value.getMonth(),
    value.getDate() + days,
    value.getHours(),
    value.getMinutes(),
    value.getSeconds(),
    value.getMilliseconds(),
  );
}

function endOfDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate(), 23, 59, 59, 999);
}

function endOfWeek(value: Date): Date {
  const day = value.getDay();
  const sundayOffset = day === 0 ? 0 : 7 - day;
  return endOfDay(addDays(value, sundayOffset));
}

function formatSelectedPeriodSummary(
  mode: KanbanVelocityMode,
  offset: number,
  periodLabel: string,
): string {
  const currentLabel = mode === "daily" ? "Last 30 days" : "Last 12 weeks";
  if (offset === 0) {
    return `${currentLabel} · ${periodLabel}`;
  }

  const windowLabel = offset === 1 ? "window" : "windows";
  const rangeLabel = mode === "daily" ? "30-day period" : "12-week period";
  return `${rangeLabel} ${offset} ${windowLabel} back · ${periodLabel}`;
}

function formatVelocityRangeExecutionTime(stats: {
  medianMs: number | null;
  includedCount: number;
  excludedCount: number;
}) {
  const sampleLabel = stats.includedCount === 1 ? "ticket" : "tickets";
  const excludedLabel = stats.excludedCount === 1 ? "excluded" : "excluded";
  const median = formatExecutionTimeDuration(stats.medianMs);
  if (!median) {
    return `Median execution time unavailable · ${stats.includedCount} ${sampleLabel} · ${stats.excludedCount} ${excludedLabel}`;
  }
  return `Median execution time ${median} · ${stats.includedCount} ${sampleLabel} · ${stats.excludedCount} ${excludedLabel}`;
}

function formatVelocityLegendDetail(entry: KanbanVelocityLegendEntry): string {
  const countLabel = entry.total === 1 ? "1 completed task" : `${entry.total} completed tasks`;
  return `${entry.epicDetailLabel}: ${countLabel}`;
}
