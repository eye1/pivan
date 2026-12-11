import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { init, type ECharts } from "echarts/core";
import type { KanbanCompletionBreakdown } from "../model/kanbanCompletionBreakdown";
import { buildCompletionBreakdownChart } from "../model/kanbanCompletionBreakdownChart";
import type { KanbanVelocityMode } from "../model/kanbanVelocity";

type Props = {
  title: string;
  headingId: string;
  model: KanbanCompletionBreakdown;
  mode: KanbanVelocityMode;
  emptyMessage: string;
  children?: ReactNode;
};

export function KanbanCompletionChart({
  title,
  headingId,
  model,
  mode,
  emptyMessage,
  children,
}: Props) {
  return (
    <section className="kanban-analytics-section" aria-labelledby={headingId}>
      <div className="kanban-analytics-section-header">
        <h3 id={headingId}>{title}</h3>
        {children}
      </div>
      {model.total ? (
        <>
          <CompletionPlot
            key={`${mode}:${model.buckets[0]?.key}`}
            title={title}
            model={model}
            mode={mode}
          />
          <ul
            className="kanban-velocity-legend kanban-completion-legend"
            aria-label={`${title} legend`}
          >
            {model.legend.map(({ id, label, count, color, members }) => {
              const chip = (
                <>
                  <span className="kanban-velocity-swatch" style={{ background: color }} />
                  <span>{label}</span>
                  <strong>{count}</strong>
                </>
              );
              return members ? (
                <li key={id}>
                  <details>
                    <summary className="kanban-velocity-legend-item kanban-completion-other">
                      {chip}
                    </summary>
                    <ul>
                      {members.map((member, index) => (
                        <li key={index}>
                          {member.label}: {member.count}
                        </li>
                      ))}
                    </ul>
                  </details>
                </li>
              ) : (
                <li key={id} className="kanban-velocity-legend-item">
                  {chip}
                </li>
              );
            })}
          </ul>
          <details className="kanban-completion-details">
            <summary>Bucket details</summary>
            <ul>
              {model.buckets.map(({ key, detailLabel, total, segments }) => (
                <li key={key}>
                  {detailLabel}: {total} completed
                  {segments.length > 0 &&
                    ` — ${segments
                      .map(({ label, count, members }) => {
                        const breakdown = members
                          ?.map((member) => `${member.label}: ${member.count}`)
                          .join(", ");
                        return `${label}: ${count}${breakdown ? ` (${breakdown})` : ""}`;
                      })
                      .join("; ")}`}
                </li>
              ))}
            </ul>
          </details>
        </>
      ) : (
        <p className="kanban-velocity-empty kanban-completion-empty" aria-live="polite">
          {emptyMessage}
        </p>
      )}
    </section>
  );
}

function CompletionPlot({ title, model, mode }: Pick<Props, "title" | "model" | "mode">) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);
  const option = useMemo(() => buildCompletionBreakdownChart(model, mode), [model, mode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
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
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, { replaceMerge: ["series"] });
    chart.resize();
  }, [option]);

  return (
    <div className="kanban-velocity-chart kanban-completion-chart">
      <div
        ref={containerRef}
        className="kanban-completion-echarts"
        role="img"
        aria-label={`${title} chart`}
      />
    </div>
  );
}
