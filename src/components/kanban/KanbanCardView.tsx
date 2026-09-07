import type { ReactNode } from "react";
import type { CiMonitorRecord } from "../../types";
import type { StartDispatcherHandler } from "./kanbanBoardUi";
import type { KanbanCard } from "../../lib/kanbanBoard";
import {
  deriveKanbanSessionTraceability,
  deriveSingleCardDispatcherEligibility,
} from "../../lib/kanbanScheduler";
import { deriveStartWorkflowEligibility } from "../../lib/kanbanWorkflow";
import { piSessionStatusClass } from "../../lib/piSessionShellModel";
import { useAppSelector } from "../../store/hooks";
import { selectKanbanDispatcherStatus } from "../../store/selectors/kanbanSessionSelectors";

function KanbanBadge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: string;
  className?: string;
}) {
  return (
    <span className={["kanban-badge", tone, className].filter(Boolean).join(" ")}>{children}</span>
  );
}
function DispatcherSessionDot({ piSession }: { piSession: string | null | undefined }) {
  const status = useAppSelector((state) => selectKanbanDispatcherStatus(state, piSession));
  const statusClass = piSessionStatusClass(status ?? "disconnected");
  if (statusClass === "pi-session-tab-status-unknown" || !status) return null;
  const label = `Dispatcher session: ${status[0].toUpperCase()}${status.slice(1)}`;
  return (
    <span className={statusClass} role="img" title={label} aria-label={label}>
      <span className="pi-session-tab-status-dot" aria-hidden="true" />
    </span>
  );
}

export function CardSignalBadges({
  card,
  liveCockpitSessionIds = [],
  localResumeSessionPath = null,
  ciMonitorRecord,
}: {
  card: KanbanCard;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
}) {
  const traceability = deriveKanbanSessionTraceability(card.task, liveCockpitSessionIds, {
    localSessionPath: localResumeSessionPath,
  });
  return (
    <>
      {typeof card.task.progressPercent === "number" ? (
        <KanbanBadge className="kanban-progress-badge">{card.task.progressPercent}%</KanbanBadge>
      ) : null}
      {card.overlays.blocked ? <KanbanBadge tone="danger">blocked</KanbanBadge> : null}
      {card.overlays.qaFailed ? <KanbanBadge tone="danger">QA failed</KanbanBadge> : null}
      <DispatcherSessionDot piSession={card.task.kanban?.scheduler?.piSession} />
      {ciMonitorRecord?.state === "failed" ? (
        <KanbanBadge tone="danger">CI failed</KanbanBadge>
      ) : null}
      {ciMonitorRecord?.state === "unavailable" ? (
        <KanbanBadge tone="warning">CI unavailable</KanbanBadge>
      ) : null}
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
  localResumeSessionPath,
  ciMonitorRecord,
}: {
  card: KanbanCard;
  selected: boolean;
  onShowDetails: (card: KanbanCard) => void;
  onStartDispatcher?: StartDispatcherHandler;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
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
  const stateClasses = [selected ? "selected" : "", "compact"].filter(Boolean).join(" ");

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
        <CardSignalBadges
          card={card}
          liveCockpitSessionIds={liveCockpitSessionIds}
          localResumeSessionPath={localResumeSessionPath}
          ciMonitorRecord={ciMonitorRecord}
        />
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
