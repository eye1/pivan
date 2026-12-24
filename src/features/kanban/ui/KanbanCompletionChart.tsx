import { useEffect, useRef, type ReactNode } from "react";
import { init, type ECharts } from "echarts/core";
import type { KanbanCompletionBreakdown } from "../model/kanbanCompletionBreakdown";
import {
  buildCompletionBreakdownChart,
  formatCompletionShare,
} from "../model/kanbanCompletionBreakdownChart";

type Props = {
  title: string;
  headingId: string;
  model: KanbanCompletionBreakdown;
  emptyMessage: string;
  children?: ReactNode;
};

export function KanbanCompletionChart({ title, headingId, model, emptyMessage, children }: Props) {
  return (
    <section className="kanban-analytics-section" aria-labelledby={headingId}>
      <div className="kanban-analytics-section-header">
        <h3 id={headingId}>{title}</h3>
        {children}
      </div>
      {model.total ? (
        <>
          <div className="kanban-completion-chart">
            <CompletionPlot title={title} model={model} />
            <ul className="kanban-completion-legend" aria-label={`${title} legend`} role="list">
              {model.legend.map(({ id, label, count, color, members }) => {
                const values = (
                  <>
                    <span className="kanban-velocity-swatch" style={{ background: color }} />
                    <span className="kanban-completion-label" title={label}>
                      {label}
                    </span>
                    <strong>{count}</strong>
                    <span>{formatCompletionShare(count, model.total)}</span>
                  </>
                );
                return members ? (
                  <li key={id}>
                    <details>
                      <summary className="kanban-completion-row">{values}</summary>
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
                  <li key={id} className="kanban-completion-row">
                    {values}
                  </li>
                );
              })}
            </ul>
          </div>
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

function CompletionPlot({ title, model }: Pick<Props, "title" | "model">) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ECharts | null>(null);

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
    chart.setOption(buildCompletionBreakdownChart(model), true);
    chart.resize();
  }, [model]);

  return (
    <div
      ref={containerRef}
      className="kanban-completion-echarts"
      role="img"
      aria-label={`${title} pie chart`}
    />
  );
}
