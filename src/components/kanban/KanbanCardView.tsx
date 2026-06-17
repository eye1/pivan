import type { ReactNode } from "react";
import type { TaskSummary } from "../../types";
import type { KanbanCard } from "../../lib/kanbanBoard";
import { TaskStatusBadge } from "../../sharedComponents";
import {
  deriveKanbanSessionTraceability,
  deriveSingleCardDispatcherEligibility,
} from "../../lib/kanbanScheduler";
import { deriveStartWorkflowEligibility } from "../../lib/kanbanWorkflow";

function KanbanBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`kanban-badge ${tone}`}>{children}</span>;
}
export function CardSignalBadges({
  card,
  liveCockpitSessionIds = [],
}: {
  card: KanbanCard;
  liveCockpitSessionIds?: number[];
}) {
  const traceability = deriveKanbanSessionTraceability(card.task, liveCockpitSessionIds);
  return (
    <>
      {card.overlays.blocked ? <KanbanBadge tone="danger">blocked</KanbanBadge> : null}
      {card.overlays.qaFailed ? <KanbanBadge tone="danger">QA failed</KanbanBadge> : null}
      {traceability.resumeAvailable ? (
        <KanbanBadge tone="warning">resume available</KanbanBadge>
      ) : null}
      {card.metadata?.warnings.length ? (
        <KanbanBadge tone="danger">metadata warning</KanbanBadge>
      ) : null}
    </>
  );
}

export function KanbanCardView({
  card,
  selected,
  onShowDetails,
  onStartDispatcher,
  liveCockpitSessionIds,
}: {
  card: KanbanCard;
  selected: boolean;
  onShowDetails: (card: KanbanCard) => void;
  onStartDispatcher?: (task: TaskSummary) => void;
  liveCockpitSessionIds?: number[];
}) {
  const task = card.task;
  const metadata = card.metadata;
  const workflowEligibility = deriveStartWorkflowEligibility(task);
  const dispatcherEligibility = deriveSingleCardDispatcherEligibility(task);
  const canStartTask = Boolean(
    onStartDispatcher &&
    ((!metadata && workflowEligibility.eligible) ||
      (metadata?.modeType === "Dispatcher-managed" && dispatcherEligibility.eligible)),
  );
  const stateClasses = [
    selected ? "selected" : "",
    "compact",
    card.overlays.blocked ? "is-blocked" : "",
    card.overlays.qaFailed ? "is-qa-failed" : "",
    card.overlays.highRisk ? "is-high-risk" : "",
    card.overlays.running ? "is-running" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article className={`kanban-card ${stateClasses}`} data-testid="kanban-card">
      <button
        className="kanban-card-main"
        type="button"
        title={card.tooltip}
        onClick={() => onShowDetails(card)}
      >
        <span className="kanban-card-title-row">
          <span className="kanban-card-task-id">{task.id}</span>
          <span className="kanban-card-epic-tag" aria-label={`Epic ${card.epicTag}`}>
            {card.epicTag}
          </span>
          <span className="kanban-card-title">{task.slug}</span>
          <span className="kanban-card-status">
            <TaskStatusBadge task={task} />
          </span>
          {card.overlays.locked ? (
            <span
              className="task-lock-indicator"
              title={`Locked by ${task.lock?.owner ?? "unknown"}`}
              aria-label="Locked task"
            >
              🔒
            </span>
          ) : null}
        </span>
        <span className="kanban-card-summary">{card.summary}</span>
        {card.showNextAction ? (
          <span className="kanban-card-next-action">Next: {card.nextAction}</span>
        ) : null}
      </button>

      <div className="kanban-card-overlays" aria-label="Card overlays">
        <CardSignalBadges card={card} liveCockpitSessionIds={liveCockpitSessionIds} />
      </div>

      <div className="kanban-card-actions">
        <button
          type="button"
          className="secondary-button compact-button active-toggle"
          onClick={() => onShowDetails(card)}
        >
          Details
        </button>
        {canStartTask ? (
          <button
            type="button"
            className="secondary-button compact-button"
            title="Start one Pi session that tries to complete this task from canonical task files"
            onClick={() => onStartDispatcher?.(task)}
          >
            Start task
          </button>
        ) : null}
      </div>
    </article>
  );
}
