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
import type { WorkspaceSummary } from "../../types";
import {
  deriveKanbanVelocity,
  describeVelocityBucket,
  formatLeadTimeDuration,
  type KanbanVelocityLegendEntry,
  type KanbanVelocityMode,
} from "../../lib/kanbanVelocity";
import { buildKanbanVelocityChartOption } from "../../lib/kanbanVelocityChart";
import { useModalEscapeClose } from "../../hooks/useModalEscapeClose";

type KanbanVelocityDialogProps = {
  workspace: WorkspaceSummary | null;
  onClose: () => void;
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
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const chartInstanceRef = useRef<ECharts | null>(null);
  useModalEscapeClose(onClose);
  const model = useMemo(() => deriveKanbanVelocity(workspace, mode), [workspace, mode]);
  const chartOption = useMemo(() => buildKanbanVelocityChartOption(model), [model]);
  const latestBucket = model.buckets[model.buckets.length - 1];
  const rangeLeadTime = formatVelocityRangeLeadTime(model.leadTime);

  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return undefined;

    const chart = init(container, undefined, { renderer: "svg" });
    chartInstanceRef.current = chart;
    chart.setOption(chartOption, true);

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
      chart.dispose();
      if (chartInstanceRef.current === chart) {
        chartInstanceRef.current = null;
      }
    };
  }, [chartOption]);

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
            <h2 id="kanban-velocity-title">Velocity</h2>
            <p className="kanban-velocity-description">
              Completed tasks by epic with median lead time across the selected workspace. Kanban
              filters do not change this chart.
            </p>
          </div>
          <button
            type="button"
            className="modal-close"
            onClick={onClose}
            aria-label="Close Velocity"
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

          <div className="kanban-velocity-summary" aria-live="polite">
            <span className="kanban-velocity-summary-completions">
              <strong>{model.grandTotal}</strong> completed{" "}
              {model.grandTotal === 1 ? "task" : "tasks"}
            </span>
            <span>{mode === "daily" ? "Last 30 days" : "Last 12 weeks"}</span>
            <span className="kanban-velocity-summary-lead-time">{rangeLeadTime}</span>
          </div>

          {model.grandTotal === 0 ? (
            <div className="kanban-velocity-empty" role="status">
              No completed tasks with dated completion evidence were found in this {mode} range.
            </div>
          ) : null}

          {model.grandTotal > 0 && model.leadTime.includedCount === 0 ? (
            <div className="kanban-velocity-empty" role="status">
              No eligible lead-time samples were found for the completed tasks in this {mode} range.
              Completion bars remain visible, but median markers are omitted.
            </div>
          ) : null}

          <div className="kanban-velocity-chart" aria-label="Velocity chart">
            <div
              ref={chartContainerRef}
              className="kanban-velocity-echarts"
              role="img"
              aria-label="Velocity completion and median lead time chart"
              data-velocity-mode={mode}
              data-latest-bucket-key={latestBucket?.key ?? ""}
              data-latest-bucket-label={latestBucket?.label ?? ""}
              data-lead-time-samples={model.leadTime.includedCount}
              data-lead-time-excluded={model.leadTime.excludedCount}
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

function formatVelocityRangeLeadTime(stats: {
  medianMs: number | null;
  includedCount: number;
  excludedCount: number;
}) {
  const sampleLabel = stats.includedCount === 1 ? "sample" : "samples";
  const excludedLabel = stats.excludedCount === 1 ? "excluded" : "excluded";
  const median = formatLeadTimeDuration(stats.medianMs);
  if (!median) {
    return `Median lead time unavailable · ${stats.includedCount} ${sampleLabel} · ${stats.excludedCount} ${excludedLabel}`;
  }
  return `Median lead time ${median} · ${stats.includedCount} ${sampleLabel} · ${stats.excludedCount} ${excludedLabel}`;
}

function formatVelocityLegendDetail(entry: KanbanVelocityLegendEntry): string {
  const countLabel = entry.total === 1 ? "1 completed task" : `${entry.total} completed tasks`;
  return `${entry.epicDetailLabel}: ${countLabel}`;
}
