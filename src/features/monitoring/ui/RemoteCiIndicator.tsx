import { useEffect, useState } from "react";
import { describeRemoteCiIndicator } from "../domain/remoteCiIndicator";
import {
  branchHealth,
  branchStateLabel,
  branchCiLink,
  retainedBranchFailures,
  repositoryContexts,
} from "../domain/branchHealth";
import { remoteCiAge } from "../domain/remoteCiFreshness";
import type {
  BranchCiOutcome,
  BranchHealthSnapshot,
  RemoteCiMonitorSnapshot,
} from "../../../shared/monitoring";
import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";

const TONE_CLASS = {
  success: "workspace-ci-indicator--success",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  unknown: "workspace-ci-indicator--unknown",
} as const;

function Freshness({ label, value, now }: { label: string; value?: string; now: number }) {
  const instant =
    value === undefined
      ? undefined
      : /T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value)
        ? Date.parse(value)
        : Number.NaN;
  return (
    <span>
      {label}{" "}
      <time dateTime={value} title={value} aria-label={`${label}: ${value ?? "never checked"}`}>
        {remoteCiAge(instant, now)}
      </time>
    </span>
  );
}

function OutcomeRow({
  outcome,
  retained = false,
  historical = false,
}: {
  outcome: BranchCiOutcome;
  retained?: boolean;
  historical?: boolean;
}) {
  const url = branchCiLink(outcome.url);
  return (
    <li>
      {retained ? "Previous failure · " : historical ? "Earlier result · " : null}
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer">
          {outcome.name ?? outcome.scope}
        </a>
      ) : (
        (outcome.name ?? outcome.scope)
      )}
      {` · ${outcome.state}${retained || historical ? ` · ${outcome.revision.slice(0, 12)}` : ""}${outcome.attempt ? ` · attempt ${outcome.attempt}` : ""}`}
      {outcome.reason ? ` · ${outcome.reason}` : ""}
    </li>
  );
}

function RepositoryDetails({
  repo,
  now,
  unavailable,
}: {
  repo: BranchHealthSnapshot["repositories"][number];
  now: number;
  unavailable: boolean;
}) {
  const inactive = repo.eligibility.state !== "active";
  return (
    <div>
      <p>
        <strong>{repo.repository}</strong>
        {inactive
          ? ` · ${repo.eligibility.state === "unknown" ? "Eligibility unknown" : "Inactive"}`
          : repo.error
            ? " · Unavailable"
            : repo.eventError
              ? " · Partial observation"
              : ""}
      </p>
      {!inactive && repo.error ? <p>{repo.error}</p> : null}
      {!inactive && repo.eventError ? <p>{repo.eventError}</p> : null}
      <p>
        <Freshness label="Repository discovery" value={repo.discoveredAt} now={now} />
      </p>
      {repo.attemptedAt && repo.attemptedAt !== repo.discoveredAt ? (
        <p>
          <Freshness label="Last repository attempt" value={repo.attemptedAt} now={now} />
        </p>
      ) : null}
      {repositoryContexts(repo).map((row) => (
        <div
          className="remote-ci-branch"
          key={row.context ? JSON.stringify(row.context) : row.branch}
        >
          <strong>
            {row.branch} ·{" "}
            {inactive || row.current === false
              ? Object.keys(row.failures).length
                ? "Retained unresolved"
                : "Retained evidence"
              : branchStateLabel(row, unavailable)}
          </strong>
          <p>
            {branchCiLink(row.commitUrl) ? (
              <a href={row.commitUrl} target="_blank" rel="noopener noreferrer">
                {row.revision?.slice(0, 12)}
              </a>
            ) : (
              (row.revision?.slice(0, 12) ?? "Revision unavailable")
            )}
            {" · "}
            <Freshness label="Last checked" value={row.checkedAt} now={now} />
          </p>
          {row.attemptedAt && row.attemptedAt !== row.checkedAt ? (
            <p>
              <Freshness label="Last attempted" value={row.attemptedAt} now={now} />
            </p>
          ) : null}
          {!inactive && row.error && row.error !== repo.error ? <p>{row.error}</p> : null}
          {row.configuration ? <p>{row.configuration.source}</p> : null}
          {inactive ? (
            <p>Not actively monitored; expiry is not recovery.</p>
          ) : unavailable || row.state === "unavailable" ? (
            <p>Last observed results</p>
          ) : null}
          <ul>
            {Object.values(row.outcomes ?? {}).map((outcome) => (
              <OutcomeRow key={outcome.scope} outcome={outcome} />
            ))}
            {retainedBranchFailures(row).map((outcome) => (
              <OutcomeRow key={`retained:${outcome.scope}`} outcome={outcome} retained />
            ))}
          </ul>
          {row.history?.length ? (
            <details>
              <summary>Branch history ({row.history.length})</summary>
              <ul>
                {row.history.map((outcome, index) => (
                  <OutcomeRow key={`${outcome.scope}:${index}`} outcome={outcome} historical />
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function RemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
}) {
  const [now, setNow] = useState(Date.now);
  // Surface-local presentation clock, not a poll/recovery timer or persisted fact.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [snapshot?.workspaceRoot]);
  const view = describeRemoteCiIndicator({ snapshot, inFlight, lastError });
  const health = branchHealth(snapshot);
  const active = health?.repositories.filter((repo) => repo.eligibility.state === "active") ?? [];
  const inactive = health?.repositories.filter((repo) => repo.eligibility.state !== "active") ?? [];
  return (
    <CopyableStatusTooltip
      hint="Remote CI"
      tooltip={view.tooltip}
      content={
        <div className="remote-ci-details">
          <strong>{view.summary}</strong>
          {view.error ? <p>{view.error}</p> : null}
          {health?.diagnostics?.length ? (
            <details>
              <summary>Enrollment diagnostics</summary>
              <ul>
                {health.diagnostics.map((item, index) => (
                  <li key={`${item.path}:${index}`}>
                    {item.path} · {item.reason}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {active.map((repo) => (
            <RepositoryDetails
              key={repo.repository}
              repo={repo}
              now={now}
              unavailable={Boolean(view.error)}
            />
          ))}
          {inactive.length ? (
            <details>
              <summary>
                Inactive / retained repositories ({inactive.length})
                {health?.summary.retained ? ` · ${health.summary.retained} unresolved` : ""}
              </summary>
              {inactive.map((repo) => (
                <RepositoryDetails
                  key={repo.repository}
                  repo={repo}
                  now={now}
                  unavailable={false}
                />
              ))}
            </details>
          ) : null}
          {health ? (
            <p>
              <Freshness label="Overall poll" value={health.checkedAt} now={now} />
            </p>
          ) : null}
        </div>
      }
    >
      <span
        className={`workspace-ci-indicator workspace-ci-indicator--remote ${TONE_CLASS[view.tone]}`}
        role="status"
        aria-label={view.ariaLabel}
      >
        <span>{view.label}</span>
      </span>
    </CopyableStatusTooltip>
  );
}
