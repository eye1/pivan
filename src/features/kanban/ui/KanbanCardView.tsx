import { canShowKanbanCardStart } from "../model/kanbanCardEligibility";
import { useContext, type ReactNode } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import { PiSessionSelectionContext } from "../../session-launch/hooks/usePiSessionShell";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import { type ResumeDispatcherHandler, type StartDispatcherHandler } from "./kanbanBoardUi";
import type { KanbanCard } from "../model/kanbanBoard";
import { shouldShowFrictionBadge } from "../model/frictionBadge";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import { piSessionStatusClass } from "../../session-launch/domain/shellModel";
import { useAppSelector } from "../../../store/hooks";
import { closedTaskPullRequestBadge } from "../model/prDeliveryFeedback";
import { selectPullRequestStateChecks } from "../state/pullRequestStateSlice";
import {
  selectKanbanDispatcherSession,
  selectKanbanDispatcherStatus,
  selectKanbanSessionPaths,
} from "../state/kanbanSessionSelectors";

function KanbanBadge({
  children,
  tone = "neutral",
  className = "",
  label,
}: {
  children: ReactNode;
  tone?: string;
  className?: string;
  label?: string;
}) {
  return (
    <span
      className={["kanban-badge", tone, className].filter(Boolean).join(" ")}
      role={label ? "note" : undefined}
      title={label}
      aria-label={label}
    >
      {children}
    </span>
  );
}
function DispatcherSessionDot({
  piSession,
  piSessionPath,
  interactive,
}: {
  piSession: string | null | undefined;
  piSessionPath: string | null | undefined;
  interactive: boolean;
}) {
  const status = useAppSelector((state) =>
    selectKanbanDispatcherStatus(state, piSession, piSessionPath),
  );
  const statusClass = piSessionStatusClass(status ?? "disconnected");
  if (statusClass === "pi-session-tab-status-unknown" || !status) return null;
  const label = `Dispatcher session: ${status[0].toUpperCase()}${status.slice(1)}`;
  if (interactive) {
    return (
      <DispatcherSessionButton
        piSession={piSession}
        piSessionPath={piSessionPath}
        statusClass={statusClass}
        label={label}
      />
    );
  }
  return (
    <span className={statusClass} role="img" title={label} aria-label={label}>
      <span className="pi-session-tab-status-dot" aria-hidden="true" />
    </span>
  );
}

function DispatcherSessionButton({
  piSession,
  piSessionPath,
  statusClass,
  label,
}: {
  piSession: string | null | undefined;
  piSessionPath: string | null | undefined;
  statusClass: string;
  label: string;
}) {
  const store = useStore<RootState>();
  const selectPiSession = useContext(PiSessionSelectionContext);
  const actionLabel = `Open Cockpit Session — ${label}`;
  return (
    <button
      type="button"
      className={`kanban-dispatcher-session-button ${statusClass}`}
      title={actionLabel}
      aria-label={actionLabel}
      onClick={(event) => {
        event.stopPropagation();
        const session = selectKanbanDispatcherSession(store.getState(), piSession, piSessionPath);
        if (session) selectPiSession?.(session.rpcSessionId, { showSession: true });
      }}
    >
      <span className="pi-session-tab-status-dot" aria-hidden="true" />
    </button>
  );
}

function CardProgressBadge({ progress }: { progress: number | null | undefined }) {
  return typeof progress === "number" ? (
    <KanbanBadge className="kanban-progress-badge">{progress}%</KanbanBadge>
  ) : null;
}

export function CardSignalBadges({
  card,
  liveCockpitSessionIds = [],
  localResumeSessionPath = null,
  ciMonitorRecord,
  showDispatcher = true,
  showProgress = true,
}: {
  card: KanbanCard;
  showProgress?: boolean;
  showDispatcher?: boolean;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
}) {
  const mapping = useAppSelector((state) => state.harness.piRpcSessionIdByCockpitId);
  const sessionPaths = useAppSelector(selectKanbanSessionPaths);
  const prChecks = useAppSelector(selectPullRequestStateChecks);
  const prBadge = closedTaskPullRequestBadge(card.task, prChecks);
  const frictionCount = card.task.unprocessedFrictionCount ?? 0;
  const traceability = deriveKanbanSessionTraceability(
    card.task,
    liveCockpitSessionIds,
    {
      localSessionPath: localResumeSessionPath,
    },
    mapping,
    sessionPaths,
  );
  return (
    <>
      {showProgress ? <CardProgressBadge progress={card.task.progressPercent} /> : null}
      {prBadge ? (
        <KanbanBadge tone={prBadge.confirmedOpen ? "warning" : "neutral"} label={prBadge.hint}>
          {prBadge.confirmedOpen ? "Done · PR open" : "Done · PR open?"}
        </KanbanBadge>
      ) : null}
      {card.overlays.blocked ? <KanbanBadge tone="danger">blocked</KanbanBadge> : null}
      {card.overlays.qaFailed ? <KanbanBadge tone="danger">QA failed</KanbanBadge> : null}
      {showDispatcher ? (
        <DispatcherSessionDot
          piSession={card.task.kanban?.scheduler?.piSession}
          piSessionPath={card.task.kanban?.scheduler?.piSessionPath}
          interactive={false}
        />
      ) : null}
      {ciMonitorRecord?.state === "failed" ? (
        <KanbanBadge tone="danger">CI failed</KanbanBadge>
      ) : null}
      {ciMonitorRecord?.state === "unavailable" ? (
        <KanbanBadge tone="warning">CI unavailable</KanbanBadge>
      ) : null}
      {traceability.resumeAvailable ? (
        <KanbanBadge tone="warning">resume available</KanbanBadge>
      ) : null}
      {card.task.kanbanReadWarnings?.length ? (
        <KanbanBadge tone="danger">metadata warning</KanbanBadge>
      ) : null}
      {shouldShowFrictionBadge(card.task) ? (
        <KanbanBadge
          label={`${frictionCount} unprocessed friction ${frictionCount === 1 ? "entry" : "entries"}`}
        >
          friction · {frictionCount}
        </KanbanBadge>
      ) : null}
    </>
  );
}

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
