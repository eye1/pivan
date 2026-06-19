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

export function KanbanDetailRail({
  card,
  onClose,
  onOpenTask,
  onOpenArtifact,
  onShowTransition,
  onStartDispatcher,
  onResumeDispatcher,
  dispatcherSaving,
  dispatcherError,
  allReposGitStatus,
  liveCockpitSessionIds,
  ciMonitorRecord,
}: {
  card: KanbanCard;
  onClose: () => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onShowTransition: (card: KanbanCard) => void;
  onStartDispatcher?: StartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherSaving: boolean;
  dispatcherError: string | null;
  allReposGitStatus?: MultiRepoGitStatus | null;
  liveCockpitSessionIds?: number[];
  ciMonitorRecord?: CiMonitorRecord;
}) {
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
  const whatsLeftText = task.whatsLeftText ?? "Open the checklist for the current phase list.";
  const evidenceText =
    metadata?.handoffEvidence ?? scheduler?.lastOutcome ?? "No explicit evidence recorded yet.";
  const blockerItems = [
    ...(!metadata ? workflowEligibility.reasons : []),
    ...(metadata?.modeType === "Dispatcher-managed" ? dispatcherEligibility.reasons : []),
    ...autonomy.gates,
    ...(metadata?.warnings ?? []),
  ];

  return (
    <aside className="kanban-detail-rail" aria-label="Kanban task detail">
      <header className="kanban-detail-header">
        <div>
          <div className="section-title no-margin">
            {task.id} — {task.slug}
          </div>
          <p>Task-first details from checklist, kanban.md, branch state, and live session data.</p>
        </div>
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={onClose}
          aria-label="Close Kanban detail"
        >
          Close
        </button>
      </header>

      <div className="kanban-detail-scroll" aria-label="Kanban task detail content">
        <section className="kanban-detail-section kanban-task-brief">
          <h3>Task brief</h3>
          <p className="kanban-detail-lede">{card.summary}</p>
          <p>
            <strong>What's left:</strong> {whatsLeftText}
          </p>
          <p className="kanban-branch-muted">Summary source: {card.summarySource}</p>
          <div className="kanban-card-overlays">
            <CardSignalBadges
              card={card}
              liveCockpitSessionIds={liveCockpitSessionIds}
              ciMonitorRecord={ciMonitorRecord}
            />
          </div>
          <dl className="kanban-detail-grid kanban-detail-status-grid">
            <div>
              <dt>Task status</dt>
              <dd>{metadataText(task.statusText, "unknown")}</dd>
            </div>
            <div>
              <dt>Checklist progress</dt>
              <dd>{task.progressPercent ?? 0}%</dd>
            </div>
            <div>
              <dt>Current lane</dt>
              <dd>{currentLaneLabel(card)}</dd>
            </div>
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
          <dl className="kanban-detail-grid">
            <div>
              <dt>Run state</dt>
              <dd>{schedulerState}</dd>
            </div>
            <div>
              <dt>Last outcome</dt>
              <dd>{metadataText(scheduler?.lastOutcome)}</dd>
            </div>
            <div>
              <dt>PR / CI / review state</dt>
              <dd className="kanban-pr-state-row">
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
              </dd>
            </div>
            <div>
              <dt>CI monitor</dt>
              <dd>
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
              </dd>
            </div>
            <div>
              <dt>Pi session</dt>
              <dd>{metadataText(scheduler?.piSession ?? traceability.reason)}</dd>
            </div>
            <div>
              <dt>Evidence</dt>
              <dd>{evidenceText}</dd>
            </div>
            <div>
              <dt>Last updated</dt>
              <dd>{metadataText(metadata?.lastUpdated)}</dd>
            </div>
            <div>
              <dt>Run ID</dt>
              <dd>{metadataText(scheduler?.runId)}</dd>
            </div>
            <div>
              <dt>Attempt</dt>
              <dd>{metadataText(scheduler?.attempt)}</dd>
            </div>
            <div>
              <dt>Deadline</dt>
              <dd>{metadataText(scheduler?.deadline)}</dd>
            </div>
            <div>
              <dt>Last heartbeat</dt>
              <dd>{metadataText(scheduler?.lastHeartbeat)}</dd>
            </div>
            <div>
              <dt>Resume prompt</dt>
              <dd>{metadataText(metadata?.handoffResumePrompt, "No explicit resume prompt")}</dd>
            </div>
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
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => onOpenTask(task)}
            >
              Open cockpit
            </button>
          </div>
          {dispatcherError ? <p className="kanban-error-text">{dispatcherError}</p> : null}
        </section>

        <section className="kanban-detail-section">
          <h3>Review and branch context</h3>
          <dl className="kanban-detail-grid">
            <div>
              <dt>Repo</dt>
              <dd>{branchPr.repoLabel}</dd>
            </div>
            <div>
              <dt>Base branch</dt>
              <dd>{branchPr.baseBranch}</dd>
            </div>
            <div>
              <dt>Feature branch</dt>
              <dd>{branchPr.featureBranch}</dd>
            </div>
            <div>
              <dt>Task backlink in PR</dt>
              <dd>{branchPr.prTaskLinkLabel}</dd>
            </div>
            <div>
              <dt>Dirty state</dt>
              <dd className={`kanban-branch-state ${branchPr.dirtyTone}`}>
                {branchPr.dirtyStateLabel}
              </dd>
            </div>
          </dl>
          <details className="kanban-advanced-controls">
            <summary>Advanced branch diagnostics</summary>
            <dl className="kanban-detail-grid">
              <div>
                <dt>Deploy target</dt>
                <dd>{metadataText(metadata?.deployTarget)}</dd>
              </div>
              <div>
                <dt>Matched root</dt>
                <dd>
                  {branchPr.matchedRootLabel ?? "—"}
                  {branchPr.matchedRootKindLabel ? (
                    <span className="kanban-branch-muted"> · {branchPr.matchedRootKindLabel}</span>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt>Current branch</dt>
                <dd>{metadataText(branchPr.branchLabel)}</dd>
              </div>
              <div>
                <dt>Upstream</dt>
                <dd>{metadataText(branchPr.upstreamLabel)}</dd>
              </div>
              <div>
                <dt>Ahead/behind</dt>
                <dd>{metadataText(branchPr.aheadBehindLabel)}</dd>
              </div>
              <div>
                <dt>Target confidence</dt>
                <dd>{branchPr.targetConfidenceLabel}</dd>
              </div>
              <div>
                <dt>Approval boundary</dt>
                <dd>{branchPr.approvalBoundaryLabel}</dd>
              </div>
              <div>
                <dt>Lane source</dt>
                <dd>
                  {card.laneSource} · {card.laneReason}
                </dd>
              </div>
            </dl>
          </details>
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
    </aside>
  );
}
