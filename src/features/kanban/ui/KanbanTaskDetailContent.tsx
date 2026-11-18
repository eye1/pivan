import type { ReactNode } from "react";
import { isProposedTask } from "../../../shared/taskCreation";
import { useAppSelector } from "../../../store/hooks";
import { selectTaskBranchCiResults } from "../../monitoring/state/remoteCiMonitorSelectors";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary } from "../../../types";
import {
  remoteCiRequestGroups,
  remoteCiHistoryGroups,
  remoteCiRequestAttempt,
  formatCheckedTime,
} from "../model/remoteCiPresentation";
import type { KanbanRemoteCiRequest } from "../../../shared/kanban";
import {
  deriveTaskBrief,
  formatKanbanLane,
  getKanbanGuardrailStatus,
  type KanbanCard,
} from "../model/kanbanBoard";
import { useTaskGitInventory } from "../../git/hooks/useTaskGitInventory";
import { buildKanbanAutonomyPolicy } from "../model/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot, type KanbanBranchPrSnapshot } from "../model/kanbanBranchPr";
import { deriveKanbanBlockerPresentation } from "../model/kanbanBlockerPresentation";
import {
  deriveKanbanSessionTraceability,
  formatSchedulerSessionCost,
} from "../model/kanbanScheduler";
import { deriveSingleCardDispatcherEligibility } from "../index";
import { deriveStartWorkflowEligibility } from "../model/kanbanWorkflow";
import {
  deriveTaskExecutionTimeDurationMs,
  formatTaskDetailsExecutionTime,
} from "../model/kanbanVelocity";
import { formatTaskModel } from "../model/modelIdentity";
import { CardSignalBadges } from "./KanbanCardView";
import { selectKanbanSessionPaths } from "../state/kanbanSessionSelectors";
import { TaskResourceSection } from "./TaskResourceSection";
import { currentLaneLabel, metadataText, type ResumeDispatcherHandler } from "./kanbanBoardUi";

type KanbanTaskDetailContentMode = "kanban" | "cockpit";

export type KanbanTaskDetailContentProps = {
  card: KanbanCard;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherSaving?: boolean;
  dispatcherError?: string | null;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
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

function CheckedTime({ value }: { value: string | null | undefined }) {
  const label = formatCheckedTime(value);
  return value ? (
    <time
      dateTime={value}
      title={value}
      tabIndex={0}
      aria-label={`${label}; original timestamp: ${value}`}
    >
      {label}
    </time>
  ) : (
    <span>{label}</span>
  );
}

function remoteCiRequestStateLabel(request: KanbanRemoteCiRequest) {
  if (request.mergeDelegation?.executionStartedAt && request.mergeDelegation.state !== "merged")
    return "merge in flight / unknown";
  if (request.mergeDelegation?.state === "revoked") return "queued merge revoked";
  if (request.state === "merge-pending")
    return "unattended merge retired — delivery session owns next action";
  if (request.state === "pending") return "hosted checks pending";
  if (request.state === "failed") return "historical failure — inspect current run";
  return "remote runner unavailable";
}

function remoteCiRequestDetail(request: KanbanRemoteCiRequest) {
  if (request.lastObservation?.error) return request.lastObservation.error;
  const control = request.mergeDelegation;
  if (control?.executionStartedAt && control.state !== "merged")
    return "Merge crossed its execution boundary; Pivan must reconcile the provider outcome. Stop/revocation cannot roll it back.";
  if (control?.state === "revoked")
    return "Unstarted queued merge revoked. PR/check observations remain available; delivery is unfinished.";
  if (request.state === "merge-pending") {
    return "Historical queued controls are inert in this runtime. The authorized delivery session owns bounded CI observation and checked foreground merge; monitoring cannot merge.";
  }
  return null;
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
          <li key={JSON.stringify([repo.key, index])}>
            <strong>
              {repo.allocationLabel} · {pr.correlationLabel}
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
  onResumeDispatcher,
  dispatcherSaving = false,
  dispatcherError = null,
  liveCockpitSessionIds,
  localResumeSessionPath = null,
  ciMonitorRecord,
  mode = "kanban",
  className,
}: KanbanTaskDetailContentProps) {
  const task = card.task;
  const checkedResults = useAppSelector((state) => selectTaskBranchCiResults(state, task.path));
  const metadata = card.metadata;
  const repositoryDisplay = metadata;
  const { inventory, refresh, refreshing, resourceInventory, refreshResources } =
    useTaskGitInventory(
      task.path,
      JSON.stringify(
        (repositoryDisplay?.repositories ?? []).map(({ name, featureBranch }) => ({
          name,
          featureBranch,
        })),
      ),
    );
  const branchPr = buildKanbanBranchPrSnapshot(repositoryDisplay, inventory.statuses, {
    ...inventory,
    retainObserved: true,
  });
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
  const mapping = useAppSelector((state) => state.harness.piRpcSessionIdByCockpitId);
  const sessionPaths = useAppSelector(selectKanbanSessionPaths);
  const traceability = deriveKanbanSessionTraceability(
    task,
    liveCockpitSessionIds ?? [],
    {
      localSessionPath: localResumeSessionPath,
    },
    mapping,
    sessionPaths,
  );
  const canResumeTask = Boolean(
    onResumeDispatcher && !dispatcherSaving && traceability.resumeAvailable,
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
        <p className="kanban-detail-lede">{deriveTaskBrief(task, metadata)}</p>
        {isProposedTask(task) ? (
          <p role="note">
            Historical proposed ticket: it cannot be started. New work uses ordinary task creation.
          </p>
        ) : null}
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
        <dl className="kanban-detail-grid kanban-detail-metadata-grid">
          <div className="kanban-detail-indicator-group">
            <DetailField label="Planning cost">
              {formatSchedulerSessionCost(metadata?.planningSessionCostUsd)}
            </DetailField>
            <DetailField label="Implementation cost">
              {formatSchedulerSessionCost(scheduler?.sessionCostUsd)}
            </DetailField>
            <DetailField label="Execution time">
              {formatTaskDetailsExecutionTime(deriveTaskExecutionTimeDurationMs(task))}
            </DetailField>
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

      <section className="kanban-detail-section kanban-pr-ci-section" aria-label="PR/CI section">
        <h3>PR/CI</h3>
        {hasRecordedPullRequests ? (
          <PullRequestEvidenceList repositoryRecords={branchPr.repositoryRecords} />
        ) : (
          <p className="kanban-branch-muted">No repository PR/CI metadata recorded.</p>
        )}
        {ciMonitorRecord ? (
          <div role="group" aria-label="CI monitor">
            <h4>CI monitor</h4>
            <p
              className={
                ciMonitorRecord.state === "failed" ? "kanban-error-text" : "kanban-branch-muted"
              }
            >
              {ciMonitorRecord.summary} · checked <CheckedTime value={ciMonitorRecord.checkedAt} />
              {ciMonitorRecord.error ? ` · ${ciMonitorRecord.error}` : ""}
            </p>
            {ciMonitorRecord.failingChecks.length ? (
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
          </div>
        ) : null}
        <div aria-label="Delivered revision CI results">
          <h4>Delivered revision checks</h4>
          {checkedResults.length ? (
            checkedResults.map((checked) => (
              <p key={`${checked.repository}:${checked.pr}:${checked.base}:${checked.revision}`}>
                <strong>
                  {checked.repository}
                  {checked.pr ? ` · PR #${checked.pr}` : ""}
                </strong>
                {" · "}
                {checked.result ? (
                  <>
                    {checked.result.state === "passed" ? "Passed" : "Failed"}
                    {` · ${checked.result.revision.slice(0, 12)} · checked `}
                    <CheckedTime value={checked.result.checkedAt} />
                    {checked.result.relation === "later-included-recovery"
                      ? " · recovery on a later included revision; not an exact-revision pass"
                      : checked.kind === "requested-revision"
                        ? " · exact requested revision"
                        : " · exact delivered revision"}
                  </>
                ) : (
                  "Unassessed"
                )}
                {checked.runLinks.map((link, index) => (
                  <span key={`${link.url}:${index}`}>
                    {" · "}
                    <a
                      className="kanban-pr-link"
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {link.label}
                    </a>
                  </span>
                ))}
              </p>
            ))
          ) : (
            <p className="kanban-branch-muted">
              No delivered-revision result available. Task completion is not CI proof.
            </p>
          )}
        </div>
        {metadata?.remoteCi ? (
          <div className="kanban-detail-stack">
            <h4>Historical CI evidence</h4>
            <p className="kanban-branch-muted">
              CI evidence observed for this task may include pre-existing runs, not executions
              launched by the task.
            </p>
            {metadata.remoteCi.activeRequests.length ? (
              <ul className="kanban-detail-list compact" aria-label="Historical remote CI requests">
                {remoteCiRequestGroups(metadata.remoteCi).map((group) => {
                  const request = group[0];
                  const detail = remoteCiRequestDetail(request);
                  return (
                    <li key={request.requestId}>
                      <strong>{request.kind}</strong> · {request.repository.owner}/
                      {request.repository.name} · {request.workflow.name ?? request.workflow.path}
                      <span className="kanban-branch-muted">
                        {` · ${remoteCiRequestStateLabel(request)} · ${request.targetRef}@${request.requiredSha.slice(0, 12)}`}
                      </span>
                      <span className="kanban-branch-muted">
                        {` · ${task.id} · ${request.workflow.path ?? request.workflow.id ?? "workflow identity incomplete"} · Run ${request.lastObservation?.runId ?? "unknown"} · attempt ${remoteCiRequestAttempt(request, metadata.remoteCi?.runHistory ?? []) ?? "unknown"} · enrollment ${request.requestId.slice(-8)}`}
                      </span>
                      {detail ? <p className="kanban-branch-muted">{detail}</p> : null}
                      <details className="remote-ci-record-details">
                        <summary>
                          Enrollment details ({group.length}{" "}
                          {group.length === 1 ? "record" : "records · shared run"})
                        </summary>
                        <pre>{JSON.stringify(group, null, 2)}</pre>
                      </details>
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
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <h4>Observed CI runs</h4>
            {metadata.remoteCi.runHistory.length ? (
              <ul className="kanban-detail-list compact" aria-label="Remote CI run history">
                {remoteCiHistoryGroups(metadata.remoteCi.runHistory)
                  .slice(-5)
                  .map((group, index) => {
                    const run = group[0];
                    return (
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
                          {` · attempt ${run.attempt ?? "unknown"} · ${run.repository.owner}/${run.repository.name} · ${run.workflow.path ?? run.workflow.id ?? run.workflow.name} · ${run.conclusion ?? run.status ?? "unknown"} · ${run.branch ?? "branch unknown"}@${run.headSha?.slice(0, 12) ?? "sha unknown"}`}
                        </span>
                        {run.coverage ? (
                          <span className="kanban-branch-muted">{` · scope ${run.coverage.requiredSha.slice(0, 12)} · ${new Set(group.flatMap((receipt) => receipt.coverage?.requiredChecks ?? [])).size} checks`}</span>
                        ) : null}
                        <details className="remote-ci-record-details">
                          <summary>
                            {group.length} {group.length === 1 ? "receipt" : "receipts"} · Observed
                            at {run.observedAt}
                          </summary>
                          <pre>{JSON.stringify(group, null, 2)}</pre>
                        </details>
                        {run.mergeError ? <p>{run.mergeError}</p> : null}
                      </li>
                    );
                  })}
              </ul>
            ) : (
              <p className="kanban-branch-muted">No remote CI runs recorded.</p>
            )}
          </div>
        ) : null}
      </section>

      <section className="kanban-detail-section">
        <h3>General info</h3>
        <p className="kanban-detail-field kanban-detail-value">{nextActionText}</p>
        <dl className="kanban-detail-grid kanban-detail-metadata-grid">
          <DetailField label="Created with Pivan">
            {metadata?.createdWithPivanVersion || "Unknown"}
          </DetailField>
          <DetailField label="Implemented with Pivan">
            {metadata?.firstImplementationPivanVersion || "Unknown"}
          </DetailField>
          <div className="kanban-detail-model-pair">
            <DetailField label="Planner model">
              {formatTaskModel(metadata?.plannerModel)}
            </DetailField>
            <DetailField label="Execution model">
              {formatTaskModel(scheduler?.executionModel)}
            </DetailField>
          </div>
          <DetailField label="Last outcome" className="kanban-detail-field-wide">
            {metadataText(scheduler?.lastOutcome)}
          </DetailField>
          <DetailField label="AI session" className="kanban-detail-field-medium">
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
        </dl>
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
        {metadata?.guardrails.length ? (
          <div>
            <p>
              Engineering observations constrain their delivery actions, not authorized analysis or
              repair.
            </p>
            <ul className="kanban-detail-list compact" aria-label="Engineering observations">
              {metadata.guardrails.map((guardrail, index) => (
                <li key={`${index}:${guardrail.label}`}>
                  {guardrail.label}: {getKanbanGuardrailStatus(guardrail)}
                  {guardrail.reason ? ` — ${guardrail.reason}` : ""}
                  {guardrail.evidence ? ` (${guardrail.evidence})` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {canResumeTask ? (
          <div className="kanban-detail-actions">
            <button
              type="button"
              className="secondary-button compact-button active-toggle"
              title={traceability.reason ?? "Start a replacement Pi RPC session for this run."}
              onClick={() => void onResumeDispatcher?.(task)}
            >
              Resume task run
            </button>
          </div>
        ) : null}
        {dispatcherError ? <p className="kanban-error-text">{dispatcherError}</p> : null}
      </section>

      <TaskResourceSection
        key={task.path}
        task={task}
        repositories={metadata?.repositories ?? []}
        inventory={resourceInventory}
        onRefreshInventory={refreshResources}
      />

      <section className="kanban-detail-section" aria-label="Workspace context">
        <h3>Workspace context</h3>
        <button
          type="button"
          className="secondary-button compact-button kanban-git-context-refresh"
          onClick={refresh}
          disabled={refreshing}
          aria-label="Refresh workspace Git context"
        >
          Refresh Git context
        </button>
        <p className="kanban-branch-muted" role="status">
          {inventory.phase === "loading"
            ? inventory.statuses
              ? "Refreshing Git context… Last observation retained."
              : "Checking Git status…"
            : inventory.phase === "failed"
              ? `Git status unavailable — scan failed. ${inventory.error ?? "Retry with Refresh Git context."} ${inventory.statuses ? "Last-known facts are unconfirmed." : "No observation available."}`
              : inventory.phase === "ready"
                ? "Last observed Git context. Refresh to check again."
                : "Git context unconfirmed. Refresh to check repository association."}
        </p>
        <dl
          className="kanban-detail-grid kanban-detail-metadata-grid"
          aria-label="Workspace context indicators"
        >
          <DetailField label="Working tree" className="kanban-detail-field-medium">
            {branchPr.dirtyStateLabel}
          </DetailField>
          {branchPr.allocationSummaryLabel ? (
            <DetailField label="Coverage" className="kanban-detail-field-medium">
              {branchPr.allocationSummaryLabel}
            </DetailField>
          ) : (
            <>
              <DetailField label="Git root" className="kanban-detail-field-medium">
                {[branchPr.matchedRootLabel, branchPr.matchedRootKindLabel]
                  .filter(Boolean)
                  .join(" · ") ||
                  (inventory.phase === "ready" ? "No matching git root" : "Git root unconfirmed")}
              </DetailField>
              <DetailField label="Branch confidence" className="kanban-detail-field-wide">
                {[branchPr.branchLabel, branchPr.targetConfidenceLabel].filter(Boolean).join(" · ")}
              </DetailField>
            </>
          )}
        </dl>
        {branchPr.allocationObservations.length ? (
          <ul
            className="kanban-detail-list compact"
            aria-label="Working tree by allocation"
            role="list"
          >
            {branchPr.allocationObservations.map((item) => (
              <li key={item.allocationKey}>
                <strong>{item.allocationLabel}</strong>
                <span className="kanban-branch-muted">{` · ${item.stateLabel}`}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="kanban-detail-section">
        <h3>Review and branch context</h3>
        {branchPr.repositoryRecords.length > 0 ? (
          <ul
            className="kanban-detail-list kanban-branch-context-list"
            aria-label="Repository branch context"
            role="list"
          >
            {branchPr.repositoryRecords.map((repo) => (
              <li key={repo.key} className="kanban-detail-field">
                <strong>{repo.repoLabel}</strong>
                <span className="kanban-branch-muted">
                  {`base ${repo.baseBranch} · feature ${repo.featureBranch}`}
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
        {metadata?.warnings.length ? (
          <ul className="kanban-detail-list warning">
            {metadata.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
      </details>
    </div>
  );
}
