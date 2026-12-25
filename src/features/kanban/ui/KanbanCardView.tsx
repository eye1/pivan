import { useAppSelector } from "../../../store/hooks";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { KanbanCard } from "../model/kanbanBoard";
import { canShowKanbanCardStart } from "../model/kanbanCardEligibility";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import { selectKanbanSessionPaths } from "../state/kanbanSessionSelectors";
import { CardProgressBadge, CardSignalBadges, DispatcherSessionDot } from "./KanbanCardSignals";
import type { ResumeDispatcherHandler, StartDispatcherHandler } from "./kanbanBoardUi";

export function KanbanCardView({
  card,
  epicPillColours,
  selected,
  onShowDetails,
  onStartDispatcher,
  onResumeDispatcher,
  dispatcherSaving = false,
  liveCockpitSessionIds,
  localResumeSessionPath,
  ciMonitorRecord,
}: {
  card: KanbanCard;
  epicPillColours?: { color: string; backgroundColor: string; borderColor: string };
  selected: boolean;
  onShowDetails: (card: KanbanCard) => void;
  onStartDispatcher?: StartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherSaving?: boolean;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
}) {
  const task = card.task;
  const mapping = useAppSelector((state) => state.harness.piRpcSessionIdByCockpitId);
  const sessionPaths = useAppSelector(selectKanbanSessionPaths);
  const { liveLinkedSession, resumeAvailable } = deriveKanbanSessionTraceability(
    task,
    liveCockpitSessionIds,
    { localSessionPath: localResumeSessionPath },
    mapping,
    sessionPaths,
  );
  const canStartTask =
    onStartDispatcher && canShowKanbanCardStart(task, { liveLinkedSession, resumeAvailable });
  const stateClasses = [selected ? "selected" : "", "compact"].filter(Boolean).join(" ");
  const successor = card.metadata?.successor;
  const successorId = successor?.match(/^epics\/[^/]+\/(T\d+)-[^/]+$/)?.[1];
  const successorLabel = successorId ? `Chained: next ${successorId}` : "Chained task";

  return (
    <article className={`kanban-card ${stateClasses}`} data-testid="kanban-card">
      <button
        className="kanban-card-main"
        data-task-id={task.id}
        data-kanban-detail-open
        type="button"
        title={card.tooltip}
        onClick={() => onShowDetails(card)}
      >
        <span className="kanban-card-title-row">
          <span className="kanban-card-task-id">{task.id}</span>
          <span
            className="kanban-card-epic-tag"
            style={epicPillColours}
            aria-label={`Epic ${card.epicTag}`}
          >
            {card.epicTag}
          </span>
          <CardProgressBadge progress={task.progressPercent} />
          {successor !== undefined ? (
            <span
              className="kanban-chain-indicator"
              role="img"
              title={successorLabel}
              aria-label={successorLabel}
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M10 13a5 5 0 0 0 7.1 0l3-3A5 5 0 0 0 13 3l-1.7 1.7" />
                <path d="M14 11a5 5 0 0 0-7.1 0l-3 3A5 5 0 0 0 11 21l1.7-1.7" />
              </svg>
            </span>
          ) : null}
          {card.overlays.locked ? (
            <span
              className="task-lock-indicator"
              role="img"
              title={`Assigned to ${task.lock?.owner ?? "unknown"}; see Details.`}
              aria-label={`Assigned to ${task.lock?.owner ?? "unknown"}`}
            >
              👤
            </span>
          ) : null}
        </span>
        <span className="kanban-card-title">{task.slug}</span>
        <span className="kanban-card-summary">{card.summary}</span>
      </button>

      <div className="kanban-card-overlays" aria-label="Card overlays">
        <CardSignalBadges
          showProgress={false}
          showDispatcher={false}
          card={card}
          liveCockpitSessionIds={liveCockpitSessionIds}
          localResumeSessionPath={localResumeSessionPath}
          ciMonitorRecord={ciMonitorRecord}
        />
      </div>

      <div className="kanban-card-actions">
        <DispatcherSessionDot
          piSession={task.kanban?.scheduler?.piSession}
          piSessionPath={task.kanban?.scheduler?.piSessionPath}
          interactive
        />
        <div className="kanban-card-action-buttons">
          <button
            type="button"
            className="secondary-button compact-button active-toggle"
            data-kanban-detail-open
            onClick={() => onShowDetails(card)}
          >
            Details
          </button>
          {resumeAvailable && onResumeDispatcher ? (
            <button
              type="button"
              className="secondary-button compact-button"
              title="Continue the existing task session."
              disabled={dispatcherSaving}
              aria-busy={dispatcherSaving}
              onClick={() => void onResumeDispatcher(task)}
            >
              Resume task
            </button>
          ) : null}
          {canStartTask ? (
            <button
              type="button"
              className="secondary-button compact-button"
              title="Start one AI session for this task."
              disabled={dispatcherSaving}
              onClick={() => onStartDispatcher?.(task)}
            >
              Start task
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}
