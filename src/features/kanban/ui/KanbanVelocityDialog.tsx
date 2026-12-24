import { useEffect, useMemo, useRef, useState } from "react";
import { BarChart, LineChart, PieChart } from "echarts/charts";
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
import {
  buildCompletionColors,
  deriveAreaBreakdown,
  deriveTypeBreakdown,
  selectBreakdownEpic,
} from "../model/kanbanCompletionBreakdown";
import { KanbanCompletionChart } from "./KanbanCompletionChart";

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

registerEchartsModules([
  AriaComponent,
  BarChart,
  LineChart,
  PieChart,
  SVGRenderer,
  DataZoomComponent,
  GridComponent,
  TooltipComponent,
]);

export function KanbanVelocityDialog({ workspace, onClose }: KanbanVelocityDialogProps) {
  const [mode, setMode] = useState<KanbanVelocityMode>("daily");
  const [periodOffset, setPeriodOffset] = useState(0);
  const selectMode = (nextMode: KanbanVelocityMode) => {
    if (nextMode !== mode) {
      setMode(nextMode);
      setPeriodOffset(0);
    }
  };
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<ECharts | null>(null);
  const latestZoomRangeRef = useRef<ChartZoomRange | null>(null);
  const chartStateRef = useRef({ mode, periodOffset, bucketCount: 0 });
  useModalEscapeClose(onClose);
  const { model, now } = useMemo(() => {
    const now = new Date();
    return { model: deriveKanbanVelocity(workspace, mode, now, periodOffset), now };
  }, [workspace, mode, periodOffset]);
  const epics = workspace?.epics;
  const [selectedEpicId, setSelectedEpicId] = useState<string | null>(null);
  const epic = selectBreakdownEpic(epics ?? [], model, selectedEpicId);
  const effectiveEpicId = epic?.id ?? null;
  if (selectedEpicId !== effectiveEpicId) setSelectedEpicId(effectiveEpicId);
  const colors = useMemo(() => buildCompletionColors(epics ?? []), [epics]);
  const byType = useMemo(
    () => deriveTypeBreakdown(epics ?? [], model, now, colors),
    [epics, model, now, colors],
  );
  const byArea = useMemo(
    () => deriveAreaBreakdown(epic, model, now, colors),
    [epic, model, now, colors],
  );
  const effectiveOffset = model.period.offset;
  if (periodOffset !== effectiveOffset) setPeriodOffset(effectiveOffset);
  const chartOption = useMemo(() => buildKanbanVelocityChartOption(model), [model]);
  const latestBucket = model.buckets[model.buckets.length - 1];
  const hasRollingMarkers = model.buckets.some(
    (bucket) => bucket.rollingExecutionTime && bucket.rollingExecutionTime.medianMs !== null,
  );
  const rangeExecutionTime = formatExecutionTimeDuration(model.executionTime.medianMs);

  useEffect(() => {
    chartStateRef.current = {
      mode,
      periodOffset: effectiveOffset,
      bucketCount: model.buckets.length,
    };
  }, [mode, effectiveOffset, model.buckets.length]);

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
  }, [mode, effectiveOffset]);

  useEffect(() => {
    const chart = chartInstanceRef.current;
    if (!chart) return;

    chart.setOption(chartOption, true);
    const restoredRange = clampChartZoomRange(
      latestZoomRangeRef.current,
      mode,
      effectiveOffset,
      model.buckets.length,
    );
    if (restoredRange) {
      chart.dispatchAction({ type: "dataZoom", ...restoredRange });
    }
    chart.resize();
  }, [chartOption, mode, effectiveOffset, model.buckets.length]);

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
          <h2 id="kanban-velocity-title">Kanban analytics</h2>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close Kanban analytics"
          >
            ×
          </button>
        </header>

        <div className="kanban-velocity-controls-row">
          <div className="kanban-velocity-controls" role="group" aria-label="Analytics range">
            <button
              type="button"
              className={mode === "daily" ? "active" : ""}
              aria-pressed={mode === "daily"}
              onClick={() => selectMode("daily")}
            >
              Daily
            </button>
            <button
              type="button"
              className={mode === "weekly" ? "active" : ""}
              aria-pressed={mode === "weekly"}
              onClick={() => selectMode("weekly")}
            >
              Weekly
            </button>
            <button
              type="button"
              className={mode === "monthly" ? "active" : ""}
              aria-pressed={mode === "monthly"}
              onClick={() => selectMode("monthly")}
            >
              Monthly
            </button>
          </div>
          <div
            className="kanban-velocity-period-controls"
            role="group"
            aria-label={`${mode} period navigation`}
          >
            <button
              type="button"
              aria-label={`Previous ${mode} period`}
              disabled={effectiveOffset >= model.period.maxOffset}
              onClick={() =>
                setPeriodOffset((offset) => Math.min(model.period.maxOffset, offset + 1))
              }
            >
              ← Previous period
            </button>
            <button
              type="button"
              aria-label={`Next ${mode} period`}
              disabled={effectiveOffset === 0}
              onClick={() => setPeriodOffset((offset) => Math.max(0, offset - 1))}
            >
              Next period →
            </button>
          </div>
        </div>

        <div
          className="kanban-velocity-body"
          role="region"
          aria-label="Analytics charts"
          tabIndex={0}
        >
          <section className="kanban-analytics-section" aria-labelledby="kanban-velocity-heading">
            <h3 id="kanban-velocity-heading">Velocity + Median Execution time</h3>
            <div className="kanban-velocity-summary" aria-live="polite">
              <dl className="kanban-velocity-summary-metrics">
                <div className="kanban-velocity-summary-completions">
                  <dt>Completed</dt>
                  <dd className="kanban-velocity-summary-value">
                    {model.grandTotal} {model.grandTotal === 1 ? "task" : "tasks"}
                  </dd>
                </div>
                <div className="kanban-velocity-summary-execution-time">
                  <dt>Median execution time</dt>
                  <dd className="kanban-velocity-summary-value">
                    {rangeExecutionTime ?? "Unavailable"}
                  </dd>
                  <dd className="kanban-velocity-summary-detail">
                    {model.executionTime.includedCount}{" "}
                    {model.executionTime.includedCount === 1 ? "ticket" : "tickets"} ·{" "}
                    {model.executionTime.excludedCount} excluded
                  </dd>
                </div>
                <div className="kanban-velocity-summary-period">
                  <dt>Period</dt>
                  <dd className="kanban-velocity-summary-window">
                    {effectiveOffset === 0
                      ? mode === "daily"
                        ? "Last 30 days"
                        : mode === "weekly"
                          ? "Last 12 weeks"
                          : "Last 12 months"
                      : `${mode === "daily" ? "30-day" : mode === "weekly" ? "12-week" : "12-month"} period ${effectiveOffset} ${effectiveOffset === 1 ? "window" : "windows"} back`}
                  </dd>
                  <dd className="kanban-velocity-summary-detail">{model.period.detailLabel}</dd>
                </div>
              </dl>
              {mode === "daily" ? (
                <p className="kanban-velocity-summary-rolling">
                  Line: 7-day rolling median execution time
                </p>
              ) : null}
            </div>

            {model.grandTotal === 0 ? (
              <div className="kanban-velocity-empty" role="status">
                No completed tasks with dated completion evidence were found in this {mode} range.
              </div>
            ) : null}

            {model.grandTotal > 0 && model.executionTime.includedCount === 0 ? (
              <div className="kanban-velocity-empty" role="status">
                No eligible execution-time tickets were found for the completed tasks in this {mode}{" "}
                range.{" "}
                {hasRollingMarkers
                  ? "Completion bars remain visible; the rolling line uses earlier completions within its 7-day window."
                  : "Completion bars remain visible, but median markers are omitted."}
              </div>
            ) : null}

            <div className="kanban-velocity-chart" aria-label="Velocity chart">
              <div
                ref={chartContainerRef}
                className="kanban-velocity-echarts"
                role="img"
                aria-label={
                  mode === "daily"
                    ? "Velocity completion and 7-day rolling median execution time chart"
                    : "Velocity completion and median execution time chart"
                }
                data-velocity-mode={mode}
                data-period-offset={model.period.offset}
                data-period-start={model.period.startKey}
                data-period-end={model.period.endKey}
                data-period-label={model.period.detailLabel}
                data-latest-bucket-key={latestBucket?.key ?? ""}
                data-latest-bucket-label={latestBucket?.label ?? ""}
                data-execution-time-samples={model.executionTime.includedCount}
                data-execution-time-excluded={model.executionTime.excludedCount}
              />
            </div>

            <div
              className="kanban-velocity-accessible-buckets"
              aria-label="Velocity bucket details"
            >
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
          </section>
          <div className="kanban-completion-sections">
            <KanbanCompletionChart
              title="Completed by type"
              headingId="kanban-type-heading"
              model={byType}
              emptyMessage="No completed tasks in this period."
            />
            <KanbanCompletionChart
              title="Completed by area"
              headingId="kanban-area-heading"
              model={byArea}
              emptyMessage={
                epic
                  ? "No completed tasks for this epic in this period."
                  : "No epics in this workspace."
              }
            >
              {epic && (
                <label className="kanban-analytics-epic">
                  Epic
                  <select
                    value={epic.id}
                    onChange={(event) => setSelectedEpicId(event.target.value)}
                  >
                    {epics?.map(({ id, slug }) => {
                      const name = slug.trim();
                      return (
                        <option key={id} value={id}>
                          {name && name !== id ? `${id} — ${name}` : id}
                        </option>
                      );
                    })}
                  </select>
                </label>
              )}
            </KanbanCompletionChart>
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
  if (!range || range.mode !== mode || range.periodOffset !== periodOffset || bucketCount <= 0)
    return null;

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

function formatVelocityLegendDetail(entry: KanbanVelocityLegendEntry): string {
  const countLabel = entry.total === 1 ? "1 completed task" : `${entry.total} completed tasks`;
  return `${entry.epicDetailLabel}: ${countLabel}`;
}
