import type { KanbanTransition } from "../../../shared/kanban";
import { formatKanbanLane } from "../model/kanbanBoard";

function StoredTaskNotes({ notes }: { notes?: string[] }) {
  if (!notes?.length) return null;
  return (
    <>
      <p>Stored notes</p>
      <ul className="kanban-detail-list kanban-detail-bullet-list" aria-label="Stored notes">
        {notes.map((note, index) => (
          <li key={`${index}:${note}`}>{note}</li>
        ))}
      </ul>
    </>
  );
}

export function TaskDetailRawTransitions({
  transitions,
  warnings,
  storedNotes,
}: {
  transitions: KanbanTransition[] | undefined;
  warnings: string[] | undefined;
  storedNotes: string[] | undefined;
}) {
  return (
    <details className="kanban-detail-section kanban-advanced-controls">
      <summary>Raw transitions and warnings</summary>
      {transitions?.length ? (
        <ul className="kanban-detail-list kanban-detail-bullet-list">
          {transitions.map((transition, index) => {
            const laneChange =
              transition.fromLane && transition.toLane
                ? `${formatKanbanLane(transition.fromLane)} → ${formatKanbanLane(transition.toLane)}`
                : transition.phase;
            const transitionDetail =
              transition.reason ?? transition.evidence ?? transition.nextAction ?? null;
            return (
              <li key={`${transition.at ?? "historical"}:${index}`}>
                {[transition.at, laneChange, transitionDetail].filter(Boolean).join(" — ")}
              </li>
            );
          })}
        </ul>
      ) : (
        <p>No raw transition history yet.</p>
      )}
      {warnings?.length ? (
        <ul className="kanban-detail-list kanban-detail-bullet-list warning">
          {warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      <StoredTaskNotes notes={storedNotes} />
    </details>
  );
}
