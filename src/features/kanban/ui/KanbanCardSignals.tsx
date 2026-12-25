import { useContext, type ReactNode } from "react";
import { useStore } from "react-redux";
import type { RootState } from "../../../store/store";
import { PiSessionSelectionContext } from "../../session-launch/hooks/usePiSessionShell";
import type { CiMonitorRecord } from "../../../shared/monitoring";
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
export function DispatcherSessionDot({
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

export function CardProgressBadge({ progress }: { progress: number | null | undefined }) {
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
  showFriction = true,
}: {
  card: KanbanCard;
  showProgress?: boolean;
  showFriction?: boolean;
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
      {showFriction && shouldShowFrictionBadge(card.task) ? (
        <KanbanBadge
          label={`${frictionCount} unprocessed friction ${frictionCount === 1 ? "entry" : "entries"}`}
        >
          friction · {frictionCount}
        </KanbanBadge>
      ) : null}
    </>
  );
}
