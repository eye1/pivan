import { useState, type ReactNode } from "react";
import type { ChangeSizeBreakdown } from "../../../shared/changeSize";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { userChangeSizeMetricChanged } from "../../../store/slices/uiPrefsSlice";
import type { KanbanCiTime, KanbanRemoteCi, KanbanRemoteCiRequest } from "../../../shared/kanban";
import { ChangeSizeView } from "../../../shared/ui/ChangeSizeView";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import { prCiToneClass, type KanbanBranchPrSnapshot } from "../model/kanbanBranchPr";
import {
  formatCiMinutes,
  taskCiTimeParts,
  presentPrCiTime,
  type summarizeCiTime,
} from "../model/prCiTime";
import {
  recordedChangeSizeSummaryParts,
  summarizeTaskPrMeasurements,
} from "../model/taskDetailPresentation";
import {
  pullRequestProviderState,
  type PullRequestStateCheck,
  type PullRequestStateChecks,
} from "../model/prDeliveryFeedback";
import {
  remoteCiRequestGroups,
  remoteCiHistoryGroups,
  remoteCiRequestAttempt,
  formatCheckedTime,
} from "../model/remoteCiPresentation";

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

function GitHubPullRequestState({
  check,
  hasReference,
}: {
  check: PullRequestStateCheck | undefined;
  hasReference: boolean;
}) {
  if (!hasReference) return <p>GitHub: no PR number or URL recorded.</p>;
  if (check?.status === "failed") return <p>GitHub: could not confirm open — {check.error}</p>;
  if (check?.status === "checked") {
    const state = pullRequestProviderState(check);
    return (
      <p>
        GitHub: {state ?? `unrecognized state (${check.state || "empty"})`} · checked{" "}
        <CheckedTime value={check.checkedAt} />
      </p>
    );
  }
  return <p>GitHub: {check?.status === "pending" ? "checking…" : "not checked yet"}</p>;
}

function PrMeasurement({
  summary,
  children,
  className = "",
}: {
  summary: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [manualOpen, setManualOpen] = useState<boolean>();
  const open = manualOpen ?? false;
  return (
    <details className={`pr-measurement-details ${className}`} open={open}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          setManualOpen(!open);
        }}
      >
        {summary}
      </summary>
      {manualOpen !== undefined && children}
    </details>
  );
}

function RecordedChangeSize({
  size,
  caption,
  coverage,
}: {
  size: ChangeSizeBreakdown;
  caption: string;
  coverage?: string;
}) {
  const metric = useAppSelector((state) => state.uiPrefs.changeSizeMetric);
  const dispatch = useAppDispatch();
  const { files, fileUnit, delta, unit } = recordedChangeSizeSummaryParts(size, metric);
  return (
    <div className="kanban-change-size kanban-frame" role="group" aria-label="Change size">
      <ChangeSizeView
        size={size}
        caption={caption}
        metric={metric}
        onMetricChange={(value) => dispatch(userChangeSizeMetricChanged(value))}
      />
      <div className="change-size-summary">
        <span>
          Change size · <strong>{files}</strong> {fileUnit}
          {coverage && ` · sum of ${coverage}`}
        </span>{" "}
        <span className="change-size-summary-total">
          <strong>{delta}</strong> {unit}
        </span>
      </div>
    </div>
  );
}

function RecordedCiTime({
  timing,
  compact = false,
  className = "",
}: {
  timing: KanbanCiTime;
  compact?: boolean;
  className?: string;
}) {
  const { summary, rows, totals } = presentPrCiTime(timing);
  const multiple = totals.count > 1;
  return (
    <PrMeasurement
      className={className}
      summary={compact ? <TaskCiTime totals={totals} /> : summary}
    >
      {!compact && <CiTimeFigures totals={totals} />}
      <ul className="pr-ci-time-runs" aria-label="CI run attempts">
        {rows.map((run) => (
          <li key={`${run.runId}:${run.attempt}`}>
            <a className="kanban-pr-link" href={run.href} target="_blank" rel="noopener noreferrer">
              {run.workflow}
            </a>
            {` · ${run.headSha.slice(0, 7)}${run.attempt > 1 ? ` · attempt ${run.attempt}` : ""}`}
            {` · ${run.conclusion.replace(/_/g, " ")}`}
            {multiple
              ? ` · ${
                  run.runners.length
                    ? run.runners
                        .map(({ runner, seconds }) => `${formatCiMinutes(seconds)} (${runner})`)
                        .join(" + ")
                    : "used time unavailable"
                } · ${run.result ?? "no result time"}`
              : ` · ${run.runners.map(({ runner }) => runner).join(", ") || "runner unavailable"}`}
          </li>
        ))}
      </ul>
    </PrMeasurement>
  );
}

function TaskCiTime({
  totals,
  coverage,
}: {
  totals: ReturnType<typeof summarizeCiTime>;
  coverage?: string;
}) {
  return taskCiTimeParts(totals, coverage).map((part, index) => (
    <span key={index} className={part.keepTogether ? "kanban-task-ci-unit" : undefined}>
      {part.figure && <strong>{part.figure}</strong>}
      {part.text}
    </span>
  ));
}

function CiTimeFigures({ totals }: { totals: ReturnType<typeof summarizeCiTime> }) {
  return (
    <dl className="pr-ci-time-totals" aria-label="CI time totals">
      <div>
        <dt>{totals.count > 1 ? "Slowest result (min)" : "Result after (min)"}</dt>
        <dd>{totals.resultMinutes ?? "Unknown"}</dd>
      </div>
      <div>
        <dt>Used (min)</dt>
        <dd>{totals.usedMinutes ?? "Unknown"}</dd>
      </div>
      <div>
        <dt>Runs</dt>
        <dd>{totals.count}</dd>
      </div>
    </dl>
  );
}

function TaskResults({
  sessions,
  repositoryRecords,
}: {
  sessions: ReactNode;
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
}) {
  const prs = repositoryRecords.flatMap(({ pullRequests }) => pullRequests);
  const { prCount, size, ci } = summarizeTaskPrMeasurements(prs);
  const coverage = (covered: number) =>
    `${covered === prCount ? prCount : `${covered} of ${prCount}`} PRs`;
  const singlePr = prCount === 1 ? prs[0] : undefined;
  const singleTiming = singlePr?.ciTime;
  const changeSize = singlePr ? singlePr.changeSize : size?.breakdown;
  return (
    <div className="kanban-task-results" role="group" aria-label="Task results">
      <div className="kanban-task-results-sessions">
        {sessions}
        {singleTiming?.runs.length ? (
          <RecordedCiTime timing={singleTiming} compact className="kanban-frame" />
        ) : !singlePr && ci ? (
          <div className="kanban-task-ci-time kanban-frame">
            <TaskCiTime totals={ci.totals} coverage={coverage(ci.covered)} />
          </div>
        ) : null}
      </div>
      {changeSize && (
        <RecordedChangeSize
          size={changeSize}
          caption={
            singlePr ? `Change size for ${singlePr.correlationLabel}` : "Combined PR change size"
          }
          coverage={!singlePr && size ? coverage(size.covered) : undefined}
        />
      )}
    </div>
  );
}

function sentenceCase(value: string) {
  const lower = value.trim().toLowerCase();
  return lower ? `${lower[0].toUpperCase()}${lower.slice(1)}` : value;
}

function PullRequestLine({
  pr,
  repoName,
  multipleRepos,
  showMeasurements,
}: {
  pr: KanbanBranchPrSnapshot["repositoryRecords"][number]["pullRequests"][number];
  repoName: string;
  multipleRepos: boolean;
  showMeasurements: boolean;
}) {
  const number = pr.numberLabel !== "—" ? pr.numberLabel : pr.label;
  return (
    <div className="kanban-pr-row">
      <span className="kanban-pr-summary">
        {multipleRepos && <span className="kanban-pr-repo">{repoName.split("/").pop()} </span>}
        {pr.href ? (
          <a
            className="kanban-pr-link"
            href={pr.href}
            title={pr.href}
            aria-label={pr.numberLabel !== "—" ? `Pull request ${pr.numberLabel}` : undefined}
            target="_blank"
            rel="noopener noreferrer"
          >
            {number}
          </a>
        ) : (
          number
        )}
        <span className="kanban-branch-muted">{` · ${sentenceCase(pr.stateLabel)} · `}</span>
        <span className={prCiToneClass(pr.ciLabel)}>{`CI ${pr.ciLabel}`}</span>
      </span>
      {showMeasurements && pr.ciTime && pr.ciTime.runs.length > 0 && (
        <RecordedCiTime timing={pr.ciTime} />
      )}
    </div>
  );
}

function PullRequestEvidenceList({
  repositoryRecords,
  prChecks,
  showMeasurements,
}: {
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  prChecks?: PullRequestStateChecks;
  showMeasurements: boolean;
}) {
  const prRepoNames = new Set(
    repositoryRecords.filter((repo) => repo.pullRequests.length > 0).map((repo) => repo.repoLabel),
  );
  const multipleRepos = prRepoNames.size > 1;
  return (
    <ul
      className="kanban-detail-list kanban-frame kanban-pr-ci-evidence-list"
      role="list"
      aria-label="Repository PR and CI evidence"
    >
      {repositoryRecords.flatMap((repo) =>
        repo.pullRequests.map((pr, index) => (
          <li
            key={JSON.stringify([
              repo.key,
              pr.numberLabel === "—" ? (pr.href ?? index) : pr.numberLabel,
            ])}
          >
            <PullRequestLine
              pr={pr}
              repoName={repo.repoLabel}
              multipleRepos={multipleRepos}
              showMeasurements={showMeasurements}
            />
            {prChecks && pr.openRequestKey ? (
              <GitHubPullRequestState
                check={prChecks[pr.openRequestKey]}
                hasReference={Boolean(pr.href?.trim()) || pr.numberLabel !== "—"}
              />
            ) : null}
          </li>
        )),
      )}
    </ul>
  );
}

export function TaskDetailPullRequestCiSection({
  taskId,
  sessions,
  repositoryRecords,
  ciMonitorRecord,
  prChecks,
  remoteCi,
}: {
  taskId: string;
  sessions: ReactNode;
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  ciMonitorRecord?: CiMonitorRecord;
  prChecks?: PullRequestStateChecks;
  remoteCi?: KanbanRemoteCi;
}) {
  const prCount = repositoryRecords.reduce((count, repo) => count + repo.pullRequests.length, 0);
  return (
    <section className="kanban-detail-section kanban-pr-ci-section" aria-label="PR/CI section">
      <TaskResults sessions={sessions} repositoryRecords={repositoryRecords} />
      <h3>PR/CI</h3>
      {prCount > 0 ? (
        <PullRequestEvidenceList
          repositoryRecords={repositoryRecords}
          prChecks={prChecks}
          showMeasurements={prCount > 1}
        />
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
            <ul
              className="kanban-detail-list kanban-detail-bullet-list warning"
              aria-label="Failing CI checks"
            >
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
          {ciMonitorRecord.pendingChecks.length ? (
            <ul
              className="kanban-detail-list kanban-detail-bullet-list"
              aria-label="Pending CI checks"
            >
              {ciMonitorRecord.pendingChecks.map((check) => (
                <li key={`${check.name}:${check.detailsUrl ?? "no-url"}`}>
                  {check.detailsUrl && /^https?:\/\/[^/\s]/i.test(check.detailsUrl) ? (
                    <a
                      className="kanban-pr-link"
                      href={check.detailsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {check.name}
                    </a>
                  ) : (
                    check.name
                  )}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      {remoteCi ? (
        <div className="kanban-detail-stack">
          <h4>Historical CI evidence</h4>
          <p className="kanban-branch-muted">
            CI evidence observed for this task may include pre-existing runs, not executions
            launched by the task.
          </p>
          {remoteCi.activeRequests.length ? (
            <ul
              className="kanban-detail-list kanban-detail-bullet-list compact"
              aria-label="Historical remote CI requests"
            >
              {remoteCiRequestGroups(remoteCi).map((group) => {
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
                      {` · ${taskId} · ${request.workflow.path ?? request.workflow.id ?? "workflow identity incomplete"} · Run ${request.lastObservation?.runId ?? "unknown"} · attempt ${remoteCiRequestAttempt(request, remoteCi?.runHistory ?? []) ?? "unknown"} · enrollment ${request.requestId.slice(-8)}`}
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
          {remoteCi.runHistory.length ? (
            <ul
              className="kanban-detail-list kanban-detail-bullet-list compact"
              aria-label="Remote CI run history"
            >
              {remoteCiHistoryGroups(remoteCi.runHistory)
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
                          {group.length} {group.length === 1 ? "receipt" : "receipts"} · Observed at{" "}
                          {run.observedAt}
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
  );
}
