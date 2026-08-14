import type { ReactNode } from "react";
import type {
  CiMonitorRecord,
  KanbanRemoteCiRequest,
  MultiRepoGitStatus,
  TaskSummary,
} from "../../types";
import type { KanbanCard } from "../../lib/kanbanBoard";
import { buildKanbanAutonomyPolicy } from "../../lib/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot, type KanbanBranchPrSnapshot } from "../../lib/kanbanBranchPr";
import { deriveKanbanBlockerPresentation } from "../../lib/kanbanBlockerPresentation";
import {
  deriveKanbanSessionTraceability,
  deriveSingleCardDispatcherEligibility,
  formatSchedulerRunState,
  formatSchedulerSessionCost,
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
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
  onRemoteCiRepair?: (task: TaskSummary, request: KanbanRemoteCiRequest) => void;
  mode?: KanbanTaskDetailContentMode;
  className?: string;
};

function DetailField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={["kanban-detail-field", className].filter(Boolean).join(" ")}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function remoteCiRequestStateLabel(request: KanbanRemoteCiRequest) {
  if (request.state === "merge-pending") return "runner merge pending";
  if (request.state === "pending") return "hosted checks pending";
  if (request.state === "failed") return "hosted checks failed — repair available";
  return "remote runner unavailable";
}

function remoteCiRequestDetail(request: KanbanRemoteCiRequest) {
  if (request.state === "merge-pending") {
    return "Pivan runtime owns the delayed ordinary checked merge/finalization tail; this is not an operator gate.";
  }
  if (request.lastObservation?.error) return request.lastObservation.error;
  return null;
}

type PullRequestPresentation =
  KanbanBranchPrSnapshot["repositoryRecords"][number]["pullRequests"][number];

function PullRequestValueList({
  repositoryRecords,
  ariaLabel,
  getValue,
}: {
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  ariaLabel: string;
  getValue: (pullRequest: PullRequestPresentation) => ReactNode;
}) {
  return (
    <ul className="kanban-detail-list compact" aria-label={ariaLabel}>
      {repositoryRecords.flatMap((repo) =>
        repo.pullRequests.map((pullRequest, index) => (
          <li
            key={`${repo.repoLabel}:${pullRequest.href ?? pullRequest.correlationLabel}:${index}`}
          >
            <strong>
              {repo.repoLabel} · {pullRequest.correlationLabel}
            </strong>
            : {getValue(pullRequest)}
          </li>
        )),
      )}
    </ul>
  );
}

function PullRequestEvidenceList({
  repositoryRecords,
}: {
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
}) {
  return (
    <ul
      className="kanban-detail-list kanban-pr-ci-evidence-list"
      aria-label="Repository PR and CI evidence"
    >
      {repositoryRecords.flatMap((repo) =>
        repo.pullRequests.map((pr, index) => (
          <li key={`${repo.repoLabel}:${pr.href ?? pr.correlationLabel}:evidence:${index}`}>
            <strong>
              {repo.repoLabel} · {pr.correlationLabel}
            </strong>
            {": "}
            {pr.href ? (
              <a
                className="kanban-pr-link"
                href={pr.href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {pr.label}
              </a>
            ) : (
              pr.label
            )}
            <span className="kanban-branch-muted">
              {` · review ${pr.stateLabel} · CI ${pr.ciLabel}`}
              {pr.taskLinkLabel !== "—" ? ` · task link ${pr.taskLinkLabel}` : ""}
            </span>
          </li>
        )),
      )}
    </ul>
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
  localResumeSessionPath = null,
  ciMonitorRecord,
  onRemoteCiRepair,
  mode = "kanban",
  className,
}: KanbanTaskDetailContentProps) {
  const task = card.task;
  const metadata = card.metadata;
  const branchPr = buildKanbanBranchPrSnapshot(metadata, allReposGitStatus);
  const hasRecordedPullRequests = branchPr.repositoryRecords.some(
    (repo) => repo.pullRequests.length > 0,
  );
  const autonomy = buildKanbanAutonomyPolicy({
    metadata,
    laneId: card.laneId,
    branchPr,
  });
  const workflowEligibility = deriveStartWorkflowEligibility(task);
  const dispatcherEligibility = deriveSingleCardDispatcherEligibility(task);
  const scheduler = metadata?.scheduler ?? null;
  const schedulerState = formatSchedulerRunState(scheduler?.runState);
  const traceability = deriveKanbanSessionTraceability(task, liveCockpitSessionIds ?? [], {
    localSessionPath: localResumeSessionPath,
  });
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
  const blockerPresentation = deriveKanbanBlockerPresentation({
    workflowEligibilityReasons: !metadata ? workflowEligibility.reasons : [],
    dispatcherEligibilityReasons:
      metadata?.modeType === "Dispatcher-managed" ? dispatcherEligibility.reasons : [],
    autonomyGates: autonomy.gates,
    metadataWarnings: metadata?.warnings ?? [],
  });
  const blockerItems = blockerPresentation.actionableBlockers;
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
            localResumeSessionPath={localResumeSessionPath}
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
          {task.hasTechSpec ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => onOpenArtifact(task, "tech-spec.md")}
            >
              Tech Spec
            </button>
          ) : null}
          {metadata ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => onOpenArtifact(task, "kanban.json")}
            >
              kanban.json
            </button>
          ) : null}
        </div>
        <p className="kanban-branch-muted">
          Checklist remains the lifecycle source of truth; kanban.json is operational run state.
        </p>
      </section>

      <section className="kanban-detail-section" aria-label="Repository PR and CI evidence section">
        <h3>Repository PR/CI evidence</h3>
        {hasRecordedPullRequests ? (
          <PullRequestEvidenceList repositoryRecords={branchPr.repositoryRecords} />
        ) : (
          <p className="kanban-branch-muted">No repository PR/CI metadata recorded.</p>
        )}
      </section>

      <section className="kanban-detail-section" aria-label="Remote CI hygiene section">
        <h3>Remote CI hygiene</h3>
        {metadata?.remoteCi ? (
          <div className="kanban-detail-stack">
            {metadata.remoteCi.activeRequests.length ? (
              <ul className="kanban-detail-list compact" aria-label="Active remote CI requests">
                {metadata.remoteCi.activeRequests.map((request) => {
                  const detail = remoteCiRequestDetail(request);
                  return (
                    <li key={request.requestId}>
                      <strong>{request.kind}</strong> · {request.repository.owner}/
                      {request.repository.name} · {request.workflow.name ?? request.workflow.path}
                      <span className="kanban-branch-muted">
                        {` · ${remoteCiRequestStateLabel(request)} · ${request.targetRef}@${request.requiredSha.slice(0, 12)}`}
                      </span>
                      {detail ? <p className="kanban-branch-muted">{detail}</p> : null}
                      {request.lastObservation?.runUrl ? (
                        <a
                          className="kanban-pr-link"
                          href={request.lastObservation.runUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Open run
                        </a>
                      ) : null}
                      {(request.state === "failed" || request.state === "unavailable") &&
                      onRemoteCiRepair ? (
                        <button
                          type="button"
                          className="secondary-button compact-button"
                          onClick={() => onRemoteCiRepair(task, request)}
                        >
                          Repair remote CI
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="kanban-branch-muted">No active remote CI requests.</p>
            )}
            {metadata.remoteCi.runHistory.length ? (
              <ul className="kanban-detail-list compact" aria-label="Remote CI run history">
                {metadata.remoteCi.runHistory.slice(-5).map((run, index) => (
                  <li key={`${run.runId ?? "run"}:${run.observedAt}:${index}`}>
                    {run.runUrl ? (
                      <a
                        className="kanban-pr-link"
                        href={run.runUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Run {run.runId ?? "unknown"}
                      </a>
                    ) : (
                      `Run ${run.runId ?? "unknown"}`
                    )}
                    <span className="kanban-branch-muted">
                      {` · ${run.conclusion ?? run.status ?? "unknown"} · ${run.branch ?? "branch unknown"}@${run.headSha?.slice(0, 12) ?? "sha unknown"}`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <p className="kanban-branch-muted">No task-linked remote CI hygiene registered.</p>
        )}
      </section>

      <section className="kanban-detail-section">
        <h3>Operator next step</h3>
        <p className="kanban-next-action-callout">{nextActionText}</p>
        <dl className="kanban-detail-grid kanban-detail-metadata-grid">
          <div className="kanban-detail-indicator-group">
            <DetailField label="Run state">{schedulerState}</DetailField>
            <DetailField label="Planning cost">
              {formatSchedulerSessionCost(metadata?.planningSessionCostUsd)}
            </DetailField>
            <DetailField label="Implementation cost">
              {formatSchedulerSessionCost(scheduler?.sessionCostUsd)}
            </DetailField>
          </div>
          <DetailField label="Execution model" className="kanban-detail-field-medium">
            {metadataText(scheduler?.executionModel)}
          </DetailField>
          <DetailField label="Last outcome" className="kanban-detail-field-wide">
            {metadataText(scheduler?.lastOutcome)}
          </DetailField>
          <DetailField label="PR" className="kanban-detail-field-wide">
            {hasRecordedPullRequests ? (
              <ul
                className="kanban-detail-list compact"
                aria-label="Repository pull request identities"
              >
                {branchPr.repositoryRecords.flatMap((repo) =>
                  repo.pullRequests.map((pr, index) => (
                    <li key={`${repo.repoLabel}:${pr.href ?? pr.correlationLabel}:${index}`}>
                      <strong>{repo.repoLabel}</strong>:{" "}
                      {pr.href ? (
                        <a
                          className="kanban-pr-link"
                          href={pr.href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {pr.label}
                        </a>
                      ) : (
                        pr.label
                      )}
                      <span className="kanban-branch-muted">
                        {pr.numberLabel !== "—" && pr.label !== pr.numberLabel
                          ? ` · ${pr.numberLabel}`
                          : ""}
                        {pr.taskLinkLabel !== "—" ? ` · task link ${pr.taskLinkLabel}` : ""}
                      </span>
                    </li>
                  )),
                )}
              </ul>
            ) : (
              "No PR recorded"
            )}
          </DetailField>
          <DetailField label="CI" className="kanban-detail-field-medium">
            {hasRecordedPullRequests ? (
              <PullRequestValueList
                repositoryRecords={branchPr.repositoryRecords}
                ariaLabel="Pull request CI states"
                getValue={(pr) => pr.ciLabel}
              />
            ) : (
              "No PR CI recorded"
            )}
          </DetailField>
          <DetailField label="Review state" className="kanban-detail-field-medium">
            {hasRecordedPullRequests ? (
              <PullRequestValueList
                repositoryRecords={branchPr.repositoryRecords}
                ariaLabel="Pull request review states"
                getValue={(pr) => pr.stateLabel}
              />
            ) : (
              "No PR review state recorded"
            )}
          </DetailField>
          <DetailField label="CI monitor" className="kanban-detail-field-medium">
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
          <DetailField label="Pi session" className="kanban-detail-field-medium">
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

      <section className="kanban-detail-section" aria-label="Workspace context">
        <h3>Workspace context</h3>
        <dl
          className="kanban-detail-grid kanban-detail-metadata-grid"
          aria-label="Workspace context indicators"
        >
          <DetailField label="Working tree" className="kanban-detail-field-medium">
            {branchPr.dirtyStateLabel}
          </DetailField>
          <DetailField label="Git root" className="kanban-detail-field-medium">
            {[branchPr.matchedRootLabel, branchPr.matchedRootKindLabel]
              .filter(Boolean)
              .join(" · ") || "No matching git root"}
          </DetailField>
          <DetailField label="Branch confidence" className="kanban-detail-field-wide">
            {[branchPr.branchLabel, branchPr.targetConfidenceLabel].filter(Boolean).join(" · ")}
          </DetailField>
        </dl>
      </section>

      <section className="kanban-detail-section">
        <h3>Review and branch context</h3>
        {branchPr.repositoryRecords.length > 0 ? (
          <ul className="kanban-detail-list" aria-label="Repository branch context">
            {branchPr.repositoryRecords.map((repo) => (
              <li key={repo.repoLabel}>
                <strong>{repo.repoLabel}</strong>
                <span className="kanban-branch-muted">
                  {` · base ${repo.baseBranch} · feature ${repo.featureBranch}`}
                  {repo.pullRequests.length > 0
                    ? ` · ${repo.pullRequests.length} PR${repo.pullRequests.length === 1 ? "" : "s"}`
                    : " · no PR"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="kanban-branch-muted">No repository execution records yet.</p>
        )}
      </section>

      <details className="kanban-detail-section kanban-advanced-controls">
        <summary>Raw transitions and warnings</summary>
        {metadata?.transitions.length ? (
          <ul className="kanban-detail-list">
            {metadata.transitions.map((transition, index) => {
              const laneChange =
                transition.fromLane && transition.toLane
                  ? `${transition.fromLane} → ${transition.toLane}`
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
