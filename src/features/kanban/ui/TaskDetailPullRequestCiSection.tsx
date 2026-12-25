import type { ChangeSize } from "../../../shared/changeSize";
import type { KanbanCiTime, KanbanRemoteCi, KanbanRemoteCiRequest } from "../../../shared/kanban";
import { ChangeSizeView } from "../../../shared/ui/ChangeSizeView";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { selectTaskBranchCiResults } from "../../monitoring/state/remoteCiMonitorSelectors";
import type { KanbanBranchPrSnapshot } from "../model/kanbanBranchPr";
import { formatCiMinutes, presentPrCiTime } from "../model/prCiTime";
import { formatRecordedChangeSizeSummary } from "../model/taskDetailPresentation";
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

function RecordedChangeSize({ size, label }: { size: ChangeSize; label: string }) {
  return (
    <details className="pr-measurement-details">
      <summary>{formatRecordedChangeSizeSummary(size)}</summary>
      <ChangeSizeView size={size} caption={`Change size for ${label}`} />
    </details>
  );
}

function RecordedCiTime({ timing }: { timing: KanbanCiTime }) {
  const { summary, rows } = presentPrCiTime(timing);
  return (
    <details className="pr-measurement-details">
      <summary>{summary}</summary>
      <ul className="pr-ci-time-runs" aria-label="CI run attempts">
        {rows.map((run) => (
          <li key={`${run.runId}:${run.attempt}`}>
            <a className="kanban-pr-link" href={run.href} target="_blank" rel="noopener noreferrer">
              {run.workflow}
            </a>
            {` · ${run.headSha.slice(0, 7)}${run.attempt > 1 ? ` · attempt ${run.attempt}` : ""}`}
            {` · ${run.conclusion.replace(/_/g, " ")}`}
            {" · "}
            {run.runners.length
              ? run.runners
                  .map(({ runner, seconds }) => `${formatCiMinutes(seconds)} (${runner})`)
                  .join(" + ")
              : "0.0 min used"}
            {" · "}
            {run.result ?? <span title="No result time">—</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

function PullRequestEvidenceList({
  repositoryRecords,
  prChecks,
}: {
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  prChecks?: PullRequestStateChecks;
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
              {` · ${prChecks && pr.openRequestKey ? "recorded" : "review"} ${pr.stateLabel} · CI ${pr.ciLabel}`}
            </span>
            {prChecks && pr.openRequestKey ? (
              <GitHubPullRequestState
                check={prChecks[pr.openRequestKey]}
                hasReference={Boolean(pr.href?.trim()) || pr.numberLabel !== "—"}
              />
            ) : null}
            {pr.changeSize ? (
              <RecordedChangeSize
                size={pr.changeSize}
                label={`${repo.allocationLabel} ${pr.correlationLabel}`}
              />
            ) : null}
            {pr.ciTime?.runs.length ? <RecordedCiTime timing={pr.ciTime} /> : null}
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
  checkedResults,
  prChecks,
  remoteCi,
}: {
  taskId: string;
  repositoryRecords: KanbanBranchPrSnapshot["repositoryRecords"];
  hasRecordedPullRequests: boolean;
  ciMonitorRecord?: CiMonitorRecord;
  checkedResults: ReturnType<typeof selectTaskBranchCiResults>;
  prChecks?: PullRequestStateChecks;
  remoteCi?: KanbanRemoteCi;
}) {
  return (
    <section className="kanban-detail-section kanban-pr-ci-section" aria-label="PR/CI section">
      <h3>PR/CI</h3>
      {hasRecordedPullRequests ? (
        <PullRequestEvidenceList repositoryRecords={repositoryRecords} prChecks={prChecks} />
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
