import { useMemo, useState, type CSSProperties } from "react";
import type { WorkspaceSummary } from "../../types";
import {
  deriveKanbanVelocity,
  describeVelocityBucket,
  type KanbanVelocityLegendEntry,
  type KanbanVelocityMode,
  type KanbanVelocitySegment,
} from "../../lib/kanbanVelocity";
import { useModalEscapeClose } from "../../hooks/useModalEscapeClose";

type KanbanVelocityDialogProps = {
  workspace: WorkspaceSummary | null;
  onClose: () => void;
};

type SegmentStyle = CSSProperties & {
  "--segment-color": string;
  "--segment-height": string;
};

export function KanbanVelocityDialog({ workspace, onClose }: KanbanVelocityDialogProps) {
  const [mode, setMode] = useState<KanbanVelocityMode>("daily");
  useModalEscapeClose(onClose);
  const model = useMemo(() => deriveKanbanVelocity(workspace, mode), [workspace, mode]);
  const maxBucketTotal = Math.max(1, ...model.buckets.map((bucket) => bucket.total));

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
              Completed tasks by epic across the selected workspace. Kanban filters do not change
              this chart.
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
          <p className="kanban-velocity-scroll-hint">
            Scroll inside this panel to review the full chart and epic legend.
          </p>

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
            <strong>{model.grandTotal}</strong> completed{" "}
            {model.grandTotal === 1 ? "task" : "tasks"}
            <span>{mode === "daily" ? "Last 30 days" : "Last 12 weeks"}</span>
          </div>

          {model.grandTotal === 0 ? (
            <div className="kanban-velocity-empty" role="status">
              No completed tasks with dated completion evidence were found in this {mode} range.
            </div>
          ) : null}

          <div className="kanban-velocity-chart" aria-label="Velocity chart">
            {model.buckets.map((bucket) => {
              const bucketDescription = describeVelocityBucket(bucket);
              return (
                <div className="kanban-velocity-bucket" key={bucket.key}>
                  <button
                    type="button"
                    className="kanban-velocity-bar-target"
                    aria-label={bucketDescription}
                  >
                    <span className="kanban-velocity-total" aria-hidden="true">
                      {bucket.total > 0 ? bucket.total : ""}
                    </span>
                    <span className="kanban-velocity-bar-track" aria-hidden="true">
                      {bucket.segments.map((segment: KanbanVelocitySegment) => (
                        <span
                          key={segment.epicId}
                          className="kanban-velocity-segment"
                          style={
                            {
                              "--segment-color": segment.color,
                              "--segment-height": `${Math.max(8, (segment.count / maxBucketTotal) * 100)}%`,
                            } as SegmentStyle
                          }
                        />
                      ))}
                    </span>
                    <span className="kanban-velocity-tooltip" role="presentation">
                      {bucketDescription}
                    </span>
                  </button>
                  <span className="kanban-velocity-axis-label">{bucket.label}</span>
                </div>
              );
            })}
          </div>

          <div className="kanban-velocity-legend" aria-label="Epic legend">
            {model.legend.map((entry: KanbanVelocityLegendEntry) => (
              <div className="kanban-velocity-legend-item" key={entry.epicId}>
                <span className="kanban-velocity-swatch" style={{ background: entry.color }} />
                <span>{entry.epicLabel}</span>
                <strong>{entry.total}</strong>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
