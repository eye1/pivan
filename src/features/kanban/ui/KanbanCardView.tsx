import { useContext, type ReactNode } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import { PiSessionSelectionContext } from "../../session-launch/hooks/usePiSessionShell";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import { isProposedTask, proposedTaskApprovalControlLabel } from "../../../shared/taskCreation";
import type { StartDispatcherHandler } from "./kanbanBoardUi";
import type { KanbanCard } from "../model/kanbanBoard";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import { deriveSingleCardDispatcherEligibility } from "../index";
import { deriveStartWorkflowEligibility } from "../model/kanbanWorkflow";
import { piSessionStatusClass } from "../../session-launch/domain/shellModel";
import { useAppSelector } from "../../../store/hooks";
import {
  selectKanbanDispatcherSession,
  selectKanbanDispatcherStatus,
} from "../state/kanbanSessionSelectors";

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
function DispatcherSessionDot({
  piSession,
  interactive,
}: {
  piSession: string | null | undefined;
  interactive: boolean;
}) {
  const status = useAppSelector((state) => selectKanbanDispatcherStatus(state, piSession));
  const statusClass = piSessionStatusClass(status ?? "disconnected");
  if (statusClass === "pi-session-tab-status-unknown" || !status) return null;
  const label = `Dispatcher session: ${status[0].toUpperCase()}${status.slice(1)}`;
  if (interactive) {
    return (
      <DispatcherSessionButton piSession={piSession} statusClass={statusClass} label={label} />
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
  statusClass,
  label,
}: {
  piSession: string | null | undefined;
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
        // A queued click must not navigate after registration/status disappears.
        const session = selectKanbanDispatcherSession(store.getState(), piSession);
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
  const traceability = deriveKanbanSessionTraceability(
    card.task,
    liveCockpitSessionIds,
    {
      localSessionPath: localResumeSessionPath,
    },
    mapping,
  );
  return (
    <>
      {showProgress ? <CardProgressBadge progress={card.task.progressPercent} /> : null}
      {card.overlays.blocked ? <KanbanBadge tone="danger">blocked</KanbanBadge> : null}
      {card.overlays.qaFailed ? <KanbanBadge tone="danger">QA failed</KanbanBadge> : null}
      {showDispatcher ? (
        <DispatcherSessionDot
          piSession={card.task.kanban?.scheduler?.piSession}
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
      {card.metadata?.warnings.length ? (
        <KanbanBadge tone="danger">metadata warning</KanbanBadge>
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
  onProposedTaskApproval,
  liveCockpitSessionIds,
  localResumeSessionPath,
  ciMonitorRecord,
}: {
  card: KanbanCard;
  epicPillColours?: { color: string; backgroundColor: string; borderColor: string };
  selected: boolean;
  onShowDetails: (card: KanbanCard) => void;
  onStartDispatcher?: StartDispatcherHandler;
  onProposedTaskApproval?: (task: KanbanCard["task"]) => void;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
}) {
  const task = card.task;
  const metadata = card.metadata;
  const workflowEligibility = deriveStartWorkflowEligibility(task);
  const dispatcherEligibility = deriveSingleCardDispatcherEligibility(task);
  const proposedTask = isProposedTask(task);
  const canReviewProposal = Boolean(proposedTask && onProposedTaskApproval);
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
          <span
            className="kanban-card-epic-tag"
            style={epicPillColours}
            aria-label={`Epic ${card.epicTag}`}
          >
            {card.epicTag}
          </span>
          <CardProgressBadge progress={task.progressPercent} />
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
        <span className="kanban-card-title" title={task.slug}>
          {task.slug}
        </span>
        <span className="kanban-card-summary">{card.summary}</span>
        {card.laneId !== "done" && card.showNextAction ? (
          <span className="kanban-card-next-action">Next: {card.nextAction}</span>
        ) : null}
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
        <DispatcherSessionDot piSession={task.kanban?.scheduler?.piSession} interactive />
        <div className="kanban-card-action-buttons">
          <button
            type="button"
            className="secondary-button compact-button active-toggle"
            onClick={() => onShowDetails(card)}
          >
            Details
          </button>
          {canReviewProposal ? (
            <button
              type="button"
              className="secondary-button compact-button active-toggle"
              title="Start a proposal approval session; this does not approve or start implementation."
              onClick={() => onProposedTaskApproval?.(task)}
            >
              {proposedTaskApprovalControlLabel()}
            </button>
          ) : null}
          {canStartTask ? (
            <button
              type="button"
              className="secondary-button compact-button"
              title="Start one AI session that tries to complete this task from canonical task files"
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
