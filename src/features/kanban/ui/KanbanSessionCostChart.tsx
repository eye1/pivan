import { useEffect, useMemo, useRef, useState } from "react";
import { init, type ECharts } from "echarts/core";
import { useSessionCost, type SessionCostState } from "../hooks/useSessionCost";
import {
  deriveSessionCost,
  describeSessionCostBucket,
  formatCompleteFrom,
  formatCost,
  type SessionCostBreakdown,
  type SessionCostModel,
} from "../model/kanbanSessionCost";
import { buildSessionCostChartOption } from "../model/kanbanSessionCostChart";
import type { KanbanVelocityMode, KanbanVelocityModel } from "../model/kanbanVelocity";
import type { EpicSummary } from "../../../types";

type Props = {
  workspaceRoot: string | null;
  velocity: KanbanVelocityModel;
  epics: readonly EpicSummary[];
};

const BUCKET_NAMES: Record<KanbanVelocityMode, [string, string]> = {
  daily: ["day includes", "days include"],
  weekly: ["week includes", "weeks include"],
  monthly: ["month includes", "months include"],
};

const BREAKDOWNS: Record<
  SessionCostBreakdown,
  { button: string; heading: string; legend: string }
> = {
  type: { button: "Session type", heading: "Cost by session type", legend: "Session types" },
  model: { button: "Model", heading: "Cost by model", legend: "Models" },
  epic: { button: "Epic", heading: "Cost by epic", legend: "Epics" },
};

function statusLines(
  { snapshot, failure }: SessionCostState,
  model: SessionCostModel,
  mode: KanbanVelocityMode,
): string[] {
  const problem = failure ?? snapshot?.error;
  const lines = problem ? [`Costs unavailable: ${problem}`] : [];
  if (!snapshot) return problem ? lines : ["No costs ready yet."];
  if (snapshot.updating && !snapshot.days.length) return [...lines, "No costs ready yet."];
  if (model.breakdown === "model" && snapshot.readingModels) {
    lines.push("Still reading older sessions for their models.");
  }
  if (snapshot.completeFrom) {
    lines.push(`Adding older days. Complete from ${formatCompleteFrom(snapshot.completeFrom)}.`);
  }
  const failed = snapshot.failedFiles;
  if (failed) lines.push(`${failed} ${failed === 1 ? "session" : "sessions"} could not be read.`);
  const partial = model.partialBuckets;
  if (partial) {
    lines.push(`${partial} ${BUCKET_NAMES[mode][partial === 1 ? 0 : 1]} unknown cost.`);
  }
  if (!model.legend.length && !problem) lines.push("No session cost in this period.");
  return lines;
}

export function KanbanSessionCostChart({ workspaceRoot, velocity, epics }: Props) {
  const { mode, buckets, period } = velocity;
  const state = useSessionCost(workspaceRoot);
  const [breakdown, setBreakdown] = useState<SessionCostBreakdown>("type");
  const days = state.snapshot?.days;
  const completeFrom = state.snapshot?.completeFrom ?? null;
  const model = useMemo(
    () => deriveSessionCost(days ?? [], buckets, mode, completeFrom, breakdown, epics),
    [days, buckets, mode, completeFrom, breakdown, epics],
  );
  const names = BREAKDOWNS[breakdown];
  return (
    <section
      className="kanban-analytics-section kanban-cost-section"
      aria-labelledby="kanban-cost-heading"
    >
      <div className="kanban-cost-header">
        <h3 id="kanban-cost-heading">{names.heading}</h3>
        {model.legend.length || model.known !== null ? (
          <span className="kanban-cost-total">Total {formatCost(model)}</span>
        ) : null}
        <div
          className="kanban-velocity-controls kanban-cost-breakdown"
          role="group"
          aria-label="Cost breakdown"
        >
          {(Object.keys(BREAKDOWNS) as SessionCostBreakdown[]).map((value) => (
            <button
              type="button"
              key={value}
              className={breakdown === value ? "active" : ""}
              aria-pressed={breakdown === value}
              onClick={() => setBreakdown(value)}
            >
              {BREAKDOWNS[value].button}
            </button>
          ))}
        </div>
      </div>
      <div className="kanban-cost-states" aria-live="polite">
        {statusLines(state, model, mode).map((line) => (
          <p className="kanban-cost-status" key={line}>
            {line}
          </p>
        ))}
      </div>
      {model.legend.length ? (
        <>
          <CostPlot model={model} mode={mode} periodOffset={period.offset} />
          <div className="kanban-cost-accessible-buckets" aria-label="Cost bucket details">
            {model.buckets.map((bucket) => (
              <button type="button" className="kanban-cost-bucket-detail" key={bucket.key}>
                {describeSessionCostBucket(bucket)}
              </button>
            ))}
          </div>
          <ul
            className="kanban-velocity-legend kanban-cost-legend"
            aria-label={names.legend}
            data-breakdown={breakdown}
          >
            {model.legend.map((entry) => (
              <li className="kanban-velocity-legend-item" key={entry.key}>
                <span className="kanban-velocity-swatch" style={{ background: entry.color }} />
                <span>{entry.label}</span>
                <strong>{formatCost(entry)}</strong>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function CostPlot({
  model,
  mode,
  periodOffset,
}: {
  model: SessionCostModel;
  mode: KanbanVelocityMode;
  periodOffset: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const periodRef = useRef("");
  const drawnRef = useRef("");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const chart = init(container, undefined, { renderer: "svg" });
    chartRef.current = chart;
    const resize = () => chart.resize();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(container);
    window.addEventListener("resize", resize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      chart.dispose();
      chartRef.current = null;
      periodRef.current = "";
      drawnRef.current = "";
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    const drawn = JSON.stringify(model);
    if (!chart || drawnRef.current === drawn) return;
    const period = `${mode}:${periodOffset}`;
    chart.setOption(
      buildSessionCostChartOption(model, mode),
      periodRef.current === period ? { replaceMerge: ["series"] } : { notMerge: true },
    );
    periodRef.current = period;
    drawnRef.current = drawn;
    chart.resize();
  }, [model, mode, periodOffset]);

  return (
    <div className="kanban-velocity-chart">
      <div
        ref={containerRef}
        className="kanban-cost-echarts"
        role="img"
        aria-label={`${BREAKDOWNS[model.breakdown].heading} chart`}
      />
    </div>
  );
}
