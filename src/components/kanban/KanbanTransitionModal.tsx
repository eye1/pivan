import { useState } from "react";
import { formatKanbanLane, type KanbanCard } from "../../lib/kanbanBoard";
import {
  KANBAN_TRANSITION_LANES,
  isReturnKanbanTransition,
  validateKanbanTransitionRequest,
  type KanbanPushbackInput,
  type KanbanTransitionLane,
  type KanbanTransitionRequest,
} from "../../lib/kanbanTransition";
import {
  currentLaneCanonicalValue,
  currentLaneLabel,
  emptyPushback,
  nextLaneSuggestion,
  type KanbanTransitionDraft,
} from "./kanbanBoardUi";

export function KanbanTransitionModal({
  card,
  initialDraft,
  saving,
  error,
  onCancel,
  onSubmit,
}: {
  card: KanbanCard;
  initialDraft?: KanbanTransitionDraft;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (request: KanbanTransitionRequest) => void;
}) {
  const previousLane = currentLaneCanonicalValue(card);
  const previousLaneLabel = currentLaneLabel(card);
  const initialTargetLane = initialDraft?.targetLane ?? nextLaneSuggestion(card);
  const [targetLane, setTargetLane] = useState<KanbanTransitionLane>(initialTargetLane);
  const [reason, setReason] = useState(
    () =>
      initialDraft?.reason ??
      `Move ${previousLaneLabel} to ${formatKanbanLane(initialTargetLane)}.`,
  );
  const [pushback, setPushback] = useState<KanbanPushbackInput>(() => ({
    ...emptyPushback(),
    ...initialDraft?.pushback,
  }));

  const isReturn = isReturnKanbanTransition(previousLane, targetLane);
  const request: KanbanTransitionRequest = {
    targetLane,
    reason,
    pushback: isReturn ? pushback : undefined,
  };
  const validationErrors = validateKanbanTransitionRequest(previousLane, request);

  function updatePushback(key: keyof KanbanPushbackInput, value: string) {
    setPushback((current) => ({ ...current, [key]: value }));
  }

  return (
    <div className="kanban-modal-backdrop" role="presentation">
      <form
        className="kanban-transition-modal"
        aria-label="Kanban transition form"
        onSubmit={(event) => {
          event.preventDefault();
          if (validationErrors.length > 0 || saving) return;
          onSubmit(request);
        }}
      >
        <header className="kanban-transition-header">
          <div>
            <div className="section-title no-margin">Transition {card.task.id}</div>
            <p>
              {card.task.slug} · {previousLaneLabel} → {formatKanbanLane(targetLane)}
            </p>
          </div>
        </header>

        <div className="kanban-transition-grid">
          <label>
            <span>Target lane</span>
            <select
              value={targetLane}
              onChange={(event) => setTargetLane(event.target.value as KanbanTransitionLane)}
            >
              {KANBAN_TRANSITION_LANES.map((lane) => (
                <option key={lane} value={lane}>
                  {formatKanbanLane(lane)}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="kanban-transition-field">
          <span>Transition reason</span>
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        {isReturn ? (
          <fieldset className="kanban-pushback-fields">
            <legend>Structured pushback</legend>
            <label>
              <span>Failed check</span>
              <input
                value={pushback.failedCheck}
                onChange={(event) => updatePushback("failedCheck", event.target.value)}
              />
            </label>
            <label>
              <span>Observed</span>
              <textarea
                value={pushback.observed}
                onChange={(event) => updatePushback("observed", event.target.value)}
              />
            </label>
            <label>
              <span>Expected</span>
              <textarea
                value={pushback.expected}
                onChange={(event) => updatePushback("expected", event.target.value)}
              />
            </label>
            <label>
              <span>Repro</span>
              <textarea
                value={pushback.repro}
                onChange={(event) => updatePushback("repro", event.target.value)}
              />
            </label>
            <label>
              <span>Evidence</span>
              <textarea
                value={pushback.evidence}
                onChange={(event) => updatePushback("evidence", event.target.value)}
              />
            </label>
            <label>
              <span>Return criteria</span>
              <textarea
                value={pushback.returnCriteria}
                onChange={(event) => updatePushback("returnCriteria", event.target.value)}
              />
            </label>
          </fieldset>
        ) : null}

        {error ? <div className="kanban-transition-error">{error}</div> : null}
        {validationErrors.length > 0 ? (
          <ul className="kanban-transition-validation">
            {validationErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : null}

        <div className="kanban-transition-actions modal-actions">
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
            disabled={saving || validationErrors.length > 0}
          >
            {saving ? "Writing…" : "Write transition"}
          </button>
        </div>
      </form>
    </div>
  );
}
