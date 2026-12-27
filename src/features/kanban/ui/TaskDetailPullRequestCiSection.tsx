import { useState, type ReactNode } from "react";
import type { ChangeSize } from "../../../shared/changeSize";
import type { KanbanCiTime, KanbanRemoteCi, KanbanRemoteCiRequest } from "../../../shared/kanban";
import { ChangeSizeView } from "../../../shared/ui/ChangeSizeView";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { KanbanBranchPrSnapshot } from "../model/kanbanBranchPr";
import { formatCiMinutes, presentPrCiTime, type summarizeCiTime } from "../model/prCiTime";
import {
  formatRecordedChangeSizeSummary,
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
  initiallyOpen,
  summary,
  openSummary = summary,
  children,
}: {
  initiallyOpen: boolean;
  summary: string;
  openSummary?: string;
  children: ReactNode;
}) {
  const [manualOpen, setManualOpen] = useState<boolean>();
  const open = manualOpen ?? initiallyOpen;
  return (
    <details className="pr-measurement-details" open={open}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          setManualOpen(!open);
        }}
      >
        {open ? openSummary : summary}
      </summary>
      {(open || manualOpen !== undefined) && children}
    </details>
  );
}

function RecordedChangeSize({
  size,
  label,
  initiallyOpen,
}: {
  size: ChangeSize;
  label: string;
  initiallyOpen: boolean;
}) {
  return (
    <PrMeasurement initiallyOpen={initiallyOpen} summary={formatRecordedChangeSizeSummary(size)}>
      <ChangeSizeView size={size} caption={`Change size for ${label}`} />
    </PrMeasurement>
  );
}

function RecordedCiTime({
  timing,
  initiallyOpen,
}: {
  timing: KanbanCiTime;
  initiallyOpen: boolean;
}) {
  const { summary, rows, totals } = presentPrCiTime(timing);
  const multiple = totals.count > 1;
  return (
    <PrMeasurement initiallyOpen={initiallyOpen} summary={summary} openSummary="CI time">
      <CiTimeFigures totals={totals} />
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

function MergedPrMeasurements({
  report: { prCount, size, ci },
}: {
  report: NonNullable<ReturnType<typeof summarizeTaskPrMeasurements>>;
}) {
  const coverage = (covered: number) =>
    `${covered === prCount ? prCount : `${covered} of ${prCount}`} PRs`;
  if (!size && !ci) return null;
  return (
    <div className="pr-measurements" role="group" aria-label="Combined PR report">
      {size && (
        <PrMeasurement
          initiallyOpen
          summary={formatRecordedChangeSizeSummary(
            size.breakdown,
            `Change size · sum of ${coverage(size.covered)}`,
          )}
        >
          <ChangeSizeView size={size.breakdown} caption="Combined PR change size" />
        </PrMeasurement>
      )}
      {ci && (
        <PrMeasurement initiallyOpen summary={`CI time · ${coverage(ci.covered)}`}>
          <CiTimeFigures totals={ci.totals} />
        </PrMeasurement>
      )}
    </div>
  );
}

function PullRequestEvidenceList({
  repositoryRecords,
  prChecks,
  initiallyOpen,
}: {
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  prChecks?: PullRequestStateChecks;
  initiallyOpen: boolean;
}) {
  return (
    <ul
      className="kanban-detail-list kanban-pr-ci-evidence-list"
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
              {` · ${prChecks && pr.openRequestKey ? "recorded" : "review"} ${pr.stateLabel} · CI ${pr.ciLabel}`}
            </span>
            {prChecks && pr.openRequestKey ? (
              <GitHubPullRequestState
                check={prChecks[pr.openRequestKey]}
                hasReference={Boolean(pr.href?.trim()) || pr.numberLabel !== "—"}
              />
            ) : null}
            {(pr.changeSize || Boolean(pr.ciTime?.runs.length)) && (
              <div className="pr-measurements">
                {pr.changeSize && (
                  <RecordedChangeSize
                    size={pr.changeSize}
                    label={`${repo.allocationLabel} ${pr.correlationLabel}`}
                    initiallyOpen={initiallyOpen}
                  />
                )}
                {pr.ciTime && pr.ciTime.runs.length > 0 && (
                  <RecordedCiTime timing={pr.ciTime} initiallyOpen={initiallyOpen} />
                )}
              </div>
            )}
          </li>
        )),
      )}
    </ul>
  );
}

export function TaskDetailPullRequestCiSection({
  taskId,
  repositoryRecords,
  hasRecordedPullRequests,
  ciMonitorRecord,
  prChecks,
  remoteCi,
}: {
  taskId: string;
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  hasRecordedPullRequests: boolean;
  ciMonitorRecord?: CiMonitorRecord;
  prChecks?: PullRequestStateChecks;
  remoteCi?: KanbanRemoteCi;
}) {
  const report = hasRecordedPullRequests ? summarizeTaskPrMeasurements(repositoryRecords) : null;
  return (
    <section className="kanban-detail-section kanban-pr-ci-section" aria-label="PR/CI section">
      <h3>PR/CI</h3>
      {report && <MergedPrMeasurements report={report} />}
      {hasRecordedPullRequests ? (
        <PullRequestEvidenceList
          repositoryRecords={repositoryRecords}
          prChecks={prChecks}
          initiallyOpen={!report}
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
          {ciMonitorRecord.pendingChecks.length ? (
            <ul className="kanban-detail-list" aria-label="Pending CI checks">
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
            <ul className="kanban-detail-list compact" aria-label="Historical remote CI requests">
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
            <ul className="kanban-detail-list compact" aria-label="Remote CI run history">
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
