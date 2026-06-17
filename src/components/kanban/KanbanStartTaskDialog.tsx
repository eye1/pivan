import { useState } from "react";
import type { TaskSummary } from "../../types";
import type { KanbanStartHitlGates } from "../../lib/kanbanScheduler";

export function StartTaskConfirmationDialog({
  task,
  saving,
  error,
  onCancel,
  onStart,
}: {
  task: TaskSummary;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onStart: (gates: KanbanStartHitlGates) => void;
}) {
  const [qaManualSmoke, setQaManualSmoke] = useState(false);
  const [reviewPr, setReviewPr] = useState(false);

  return (
    <div className="kanban-modal-backdrop" role="presentation">
      <form
        className="kanban-transition-modal kanban-start-dialog"
        aria-label="Kanban start task confirmation"
        onSubmit={(event) => {
          event.preventDefault();
          if (saving) return;
          onStart({ qaManualSmoke, reviewPr });
        }}
      >
        <header className="kanban-transition-header">
          <div>
            <div className="section-title no-margin">Start {task.id}</div>
            <p>
              {task.slug} · {task.statusText ?? "unknown status"} · {task.progressPercent ?? 0}%
            </p>
          </div>
        </header>

        <p className="kanban-detail-lede">
          Start one visible Pi RPC session from the canonical task files. By default no HITL gates
          are selected, so the run may complete end-to-end when policy allows. Select a gate only
          when this run must stop for operator confirmation.
        </p>

        <fieldset className="kanban-pushback-fields kanban-hitl-gates">
          <legend>Human-in-the-loop gates</legend>
          <label>
            <input
              type="checkbox"
              checked={qaManualSmoke}
              onChange={(event) => setQaManualSmoke(event.target.checked)}
            />
            <span>QA manual smoke confirmation</span>
            <small>Stop after validation and agent/app smoke, before Review/PR.</small>
          </label>
          <label>
            <input
              type="checkbox"
              checked={reviewPr}
              onChange={(event) => setReviewPr(event.target.checked)}
            />
            <span>Review/PR approval before merge</span>
            <small>Open/update PR and wait for green CI, then stop before merge.</small>
          </label>
        </fieldset>

        {error ? <div className="kanban-transition-error">{error}</div> : null}

        <div className="kanban-transition-actions">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={onCancel}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="secondary-button compact-button active-toggle"
            disabled={saving}
          >
            {saving ? "Starting…" : "Start task"}
          </button>
        </div>
      </form>
    </div>
  );
}
