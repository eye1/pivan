import type { ReactNode } from "react";
import type { CiMonitorRecord, MultiRepoGitStatus, TaskSummary } from "../../types";
import type { KanbanCard } from "../../lib/kanbanBoard";
import { buildKanbanAutonomyPolicy } from "../../lib/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot } from "../../lib/kanbanBranchPr";
import {
  deriveKanbanSessionTraceability,
  deriveSingleCardDispatcherEligibility,
  formatSchedulerRunState,
} from "../../lib/kanbanScheduler";
import { deriveStartWorkflowEligibility } from "../../lib/kanbanWorkflow";
import { CardSignalBadges } from "./KanbanCardView";
import {
  currentLaneLabel,
  metadataText,
  type ResumeDispatcherHandler,
  type StartDispatcherHandler,
} from "./kanbanBoardUi";

type KanbanTaskDetailContentMode = "kanban" | "cockpit";

export type KanbanTaskDetailContentProps = {
  card: KanbanCard;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onShowTransition: (card: KanbanCard) => void;
  onStartDispatcher?: StartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherSaving?: boolean;
  dispatcherError?: string | null;
  allReposGitStatus?: MultiRepoGitStatus | null;
  liveCockpitSessionIds?: number[];
  ciMonitorRecord?: CiMonitorRecord;
  mode?: KanbanTaskDetailContentMode;
  className?: string;
};

function DetailField({
  label,
  children,
  className,
  valueClassName,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  valueClassName?: string;
}) {
  return (
    <div className={["kanban-detail-field", className].filter(Boolean).join(" ")}>
      <dt>{label}</dt>
      <dd className={valueClassName}>{children}</dd>
    </div>
  );
}

export function KanbanTaskDetailContent({
  card,
  onOpenArtifact,
  onShowTransition,
  onStartDispatcher,
  onResumeDispatcher,
  dispatcherSaving = false,
  dispatcherError = null,
  allReposGitStatus,
  liveCockpitSessionIds,
  ciMonitorRecord,
  mode = "kanban",
  className,
}: KanbanTaskDetailContentProps) {
  const task = card.task;
  const metadata = card.metadata;
  const branchPr = buildKanbanBranchPrSnapshot(metadata, allReposGitStatus);
  const autonomy = buildKanbanAutonomyPolicy({
    metadata,
    laneId: card.laneId,
    branchPr,
  });
  const workflowEligibility = deriveStartWorkflowEligibility(task);
  const dispatcherEligibility = deriveSingleCardDispatcherEligibility(task);
  const scheduler = metadata?.scheduler ?? null;
  const schedulerState = formatSchedulerRunState(scheduler?.runState);
  const traceability = deriveKanbanSessionTraceability(task, liveCockpitSessionIds ?? []);
  const canResumeTask = Boolean(
    onResumeDispatcher && !dispatcherSaving && traceability.resumeAvailable,
  );
  const canStartTask = Boolean(
    onStartDispatcher &&
    !dispatcherSaving &&
    ((!metadata && workflowEligibility.eligible) ||
      (metadata?.modeType === "Dispatcher-managed" && dispatcherEligibility.eligible)),
  );
  const nextActionText = metadata?.handoffNextAction ?? card.nextAction;
  const evidenceText =
    metadata?.handoffEvidence ?? scheduler?.lastOutcome ?? "No explicit evidence recorded yet.";
  const blockerItems = [
    ...(!metadata ? workflowEligibility.reasons : []),
    ...(metadata?.modeType === "Dispatcher-managed" ? dispatcherEligibility.reasons : []),
    ...autonomy.gates,
    ...(metadata?.warnings ?? []),
  ];
  const scrollClassName = [
    "kanban-detail-scroll",
    "kanban-detail-content",
    `kanban-detail-content-${mode}`,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={scrollClassName}
      aria-label={mode === "cockpit" ? "Cockpit task detail content" : "Kanban task detail content"}
    >
      <section className="kanban-detail-section kanban-task-brief">
        <h3>Task brief</h3>
        <p className="kanban-detail-lede">{card.summary}</p>
        <div className="kanban-card-overlays">
          <CardSignalBadges
            card={card}
            liveCockpitSessionIds={liveCockpitSessionIds}
            ciMonitorRecord={ciMonitorRecord}
          />
        </div>
        <dl className="kanban-detail-grid kanban-detail-status-grid">
          <DetailField label="Task status">{metadataText(task.statusText, "unknown")}</DetailField>
          <DetailField label="Checklist progress">{task.progressPercent ?? 0}%</DetailField>
          <DetailField label="Current lane">{currentLaneLabel(card)}</DetailField>
        </dl>
      </section>

      <section className="kanban-detail-section kanban-task-files-section">
        <h3>Task files</h3>
        <p>
          {task.lock
            ? `Running lock: ${task.lock.owner} since ${task.lock.started}.`
            : "No active task lock in the workspace summary."}
        </p>
        <div className="kanban-detail-actions">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "checklist.md")}
          >
            Checklist
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "plan.md")}
          >
            Plan
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "trace.md")}
          >
            Trace
          </button>
          {metadata ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => onOpenArtifact(task, "kanban.md")}
            >
              kanban.md
            </button>
          ) : null}
        </div>
        <p className="kanban-branch-muted">
          Checklist remains the lifecycle source of truth; kanban.md is operational run state.
        </p>
      </section>

      <section className="kanban-detail-section">
        <h3>Operator next step</h3>
        <p className="kanban-next-action-callout">{nextActionText}</p>
        <dl className="kanban-detail-grid kanban-detail-metadata-grid">
          <DetailField label="Run state">{schedulerState}</DetailField>
          <DetailField label="Last outcome" className="kanban-detail-field-wide">
            {metadataText(scheduler?.lastOutcome)}
          </DetailField>
          <DetailField
            label="PR / CI / review state"
            className="kanban-detail-field-wide"
            valueClassName="kanban-pr-state-row"
          >
            <span>
              {branchPr.prHref ? (
                <a
                  className="kanban-pr-link"
                  href={branchPr.prHref}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {branchPr.prLabel}
                </a>
              ) : (
                branchPr.prLabel
              )}
              <span className="kanban-branch-muted">
                {branchPr.prNumberLabel !== "—" ? ` · ${branchPr.prNumberLabel}` : ""} ·{" "}
                {branchPr.prStateLabel}
                {branchPr.prCiLabel !== "—" ? ` · CI ${branchPr.prCiLabel}` : ""}
              </span>
            </span>
          </DetailField>
          <DetailField label="CI monitor" className="kanban-detail-field-wide">
            {ciMonitorRecord ? (
              <span
                className={ciMonitorRecord.state === "failed" ? "kanban-error-text" : undefined}
              >
                {ciMonitorRecord.summary} · checked {ciMonitorRecord.checkedAt}
                {ciMonitorRecord.error ? ` · ${ciMonitorRecord.error}` : ""}
              </span>
            ) : (
              "No monitor result yet"
            )}
          </DetailField>
          <DetailField label="Pi session" className="kanban-detail-field-wide">
            {metadataText(scheduler?.piSession ?? traceability.reason)}
          </DetailField>
          <DetailField
            label="Evidence"
            className="kanban-detail-field-wide kanban-detail-field-noisy"
          >
            {evidenceText}
          </DetailField>
          <DetailField label="Last updated">{metadataText(metadata?.lastUpdated)}</DetailField>
          <DetailField label="Run ID" className="kanban-detail-field-noisy">
            {metadataText(scheduler?.runId)}
          </DetailField>
          <DetailField label="Attempt">{metadataText(scheduler?.attempt)}</DetailField>
          <DetailField label="Deadline">{metadataText(scheduler?.deadline)}</DetailField>
          <DetailField label="Last heartbeat">{metadataText(scheduler?.lastHeartbeat)}</DetailField>
          <DetailField
            label="Resume prompt"
            className="kanban-detail-field-wide kanban-detail-field-noisy"
          >
            {metadataText(metadata?.handoffResumePrompt, "No explicit resume prompt")}
          </DetailField>
        </dl>
        {ciMonitorRecord?.failingChecks.length ? (
          <ul className="kanban-detail-list warning" aria-label="Failing CI checks">
            {ciMonitorRecord.failingChecks.map((check) => (
              <li key={`${check.name}:${check.detailsUrl ?? "no-url"}`}>
                {check.detailsUrl ? (
                  <a href={check.detailsUrl} target="_blank" rel="noopener noreferrer">
                    {check.name}
                  </a>
                ) : (
                  check.name
                )}
                {check.conclusion ? ` — ${check.conclusion}` : ""}
              </li>
            ))}
          </ul>
        ) : null}
        {blockerItems.length > 0 ? (
          <ul
            className="kanban-detail-list compact warning"
            aria-label="Current blockers and gates"
          >
            {blockerItems.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : (
          <p className="kanban-branch-muted">No explicit blocker or operator gate is recorded.</p>
        )}
        <div className="kanban-detail-actions">
          <button
            type="button"
            className="secondary-button compact-button active-toggle"
            disabled={!canStartTask}
            title={
              canStartTask
                ? "Start one Pi session that tries to complete this task from canonical task files."
                : [...workflowEligibility.reasons, ...dispatcherEligibility.reasons].join(" ")
            }
            onClick={() => void onStartDispatcher?.(task)}
          >
            Start task
          </button>
          {canResumeTask ? (
            <button
              type="button"
              className="secondary-button compact-button active-toggle"
              title={traceability.reason ?? "Start a replacement Pi RPC session for this run."}
              onClick={() => void onResumeDispatcher?.(task)}
            >
              Resume task run
            </button>
          ) : null}
        </div>
        {dispatcherError ? <p className="kanban-error-text">{dispatcherError}</p> : null}
      </section>

      <section className="kanban-detail-section">
        <h3>Review and branch context</h3>
        <dl className="kanban-detail-grid kanban-detail-branch-grid">
          <DetailField label="Repo">{branchPr.repoLabel}</DetailField>
          <DetailField label="Base branch">{branchPr.baseBranch}</DetailField>
          <DetailField
            label="Feature branch"
            className="kanban-detail-field-wide kanban-detail-field-noisy"
          >
            {branchPr.featureBranch}
          </DetailField>
          <DetailField label="Task backlink in PR">{branchPr.prTaskLinkLabel}</DetailField>
          <DetailField
            label="Dirty state"
            valueClassName={`kanban-branch-state ${branchPr.dirtyTone}`}
          >
            {branchPr.dirtyStateLabel}
          </DetailField>
        </dl>
      </section>

      <details className="kanban-detail-section kanban-advanced-controls">
        <summary>Raw transitions and warnings</summary>
        {metadata?.transitions.length ? (
          <ul className="kanban-detail-list">
            {metadata.transitions.map((transition) => (
              <li key={transition.raw}>{transition.raw}</li>
            ))}
          </ul>
        ) : (
          <p>No raw transition history yet.</p>
        )}
        {metadata?.warnings.length ? (
          <ul className="kanban-detail-list warning">
            {metadata.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
        <div className="kanban-detail-actions">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onShowTransition(card)}
          >
            Open transition form
          </button>
        </div>
      </details>
    </div>
  );
}
