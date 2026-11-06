import { useEffect, useState } from "react";
import { describeRemoteCiIndicator, protectedCoverageCause } from "../domain/remoteCiIndicator";
import {
  branchHealth,
  branchDisplayName,
  branchStateLabel,
  branchCiLink,
  retainedBranchFailures,
  repositoryContexts,
  currentRepositoryContexts,
  monitoredRepository,
} from "../domain/branchHealth";
import { remoteCiAge } from "../domain/remoteCiFreshness";
import type {
  BranchCiOutcome,
  BranchHealthSnapshot,
  ProtectedBranchCi,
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
  showReason = true,
}: {
  outcome: BranchCiOutcome;
  retained?: boolean;
  historical?: boolean;
  showReason?: boolean;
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
      {showReason && outcome.reason ? ` · ${protectedCoverageCause(outcome.reason)}` : ""}
    </li>
  );
}

function BranchDetails({
  row,
  now,
  historical,
  unavailable,
}: {
  row: ProtectedBranchCi;
  now: number;
  historical: boolean;
  unavailable: boolean;
}) {
  const outcomes = [
    ...Object.values(row.outcomes ?? {}).map((outcome) => ({ outcome, retained: false })),
    ...retainedBranchFailures(row).map((outcome) => ({ outcome, retained: true })),
  ];
  return (
    <div className="remote-ci-branch">
      <strong>
        {historical ? row.branch : branchDisplayName(row)} ·{" "}
        {historical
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
      {!historical && row.error ? <p>{protectedCoverageCause(row.error)}</p> : null}
      {unavailable || row.state === "unavailable" ? <p>Last observed results</p> : null}
      <ul>
        {outcomes.slice(0, 3).map(({ outcome, retained }, index) => (
          <OutcomeRow
            key={`${outcome.scope}:${index}`}
            outcome={outcome}
            retained={retained}
            showReason={!row.error}
          />
        ))}
      </ul>
      {outcomes.length > 3 ? (
        <details>
          <summary>More observations ({outcomes.length - 3})</summary>
          <ul>
            {outcomes.slice(3).map(({ outcome, retained }, index) => (
              <OutcomeRow
                key={`${outcome.scope}:${index}`}
                outcome={outcome}
                retained={retained}
                showReason={!row.error}
              />
            ))}
          </ul>
        </details>
      ) : null}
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
  );
}

function RepositoryDetails({
  repo,
  now,
  unavailable,
  historical = false,
}: {
  repo: BranchHealthSnapshot["repositories"][number];
  now: number;
  unavailable: boolean;
  historical?: boolean;
}) {
  const current = currentRepositoryContexts(repo);
  const rows = historical ? repositoryContexts(repo) : current;
  const groups = new Map<string, ProtectedBranchCi[]>();
  for (const row of rows) {
    const cause = Object.keys(row.failures).length
      ? "Needs attention"
      : unavailable && !historical
        ? "Last known protected CI"
        : row.error
          ? protectedCoverageCause(row.error)
          : branchStateLabel(row);
    groups.set(cause, [...(groups.get(cause) ?? []), row]);
  }
  const excluded = repositoryContexts(repo).filter((row) => !current.includes(row));
  const render = (row: ProtectedBranchCi, saved = historical) => (
    <BranchDetails
      key={row.context ? JSON.stringify(row.context) : row.branch}
      row={row}
      now={now}
      historical={saved}
      unavailable={unavailable}
    />
  );
  return (
    <div>
      <p>
        <strong>{repo.repository}</strong>
        {historical
          ? ` · ${repo.eligibility.state === "unknown" ? "Eligibility unknown" : "Retained evidence"}`
          : repo.eligibility.state === "unknown"
            ? " · Eligibility verification needed"
            : repo.error || repo.eventError
              ? " · Coverage incomplete"
              : ""}
      </p>
      {!historical && repo.eligibility.state === "active" && (repo.error || repo.eventError) ? (
        <p>{protectedCoverageCause(repo.error || repo.eventError || "")}</p>
      ) : null}
      <p>
        <Freshness label="Repository discovery" value={repo.discoveredAt} now={now} />
      </p>
      {repo.attemptedAt && repo.attemptedAt !== repo.discoveredAt ? (
        <p>
          <Freshness label="Last repository attempt" value={repo.attemptedAt} now={now} />
        </p>
      ) : null}
      {[...groups]
        .sort(
          ([a], [b]) =>
            (a === "Needs attention" ? 0 : a === "Passed" ? 2 : 1) -
            (b === "Needs attention" ? 0 : b === "Passed" ? 2 : 1),
        )
        .map(([cause, group]) => (
          <section key={cause}>
            {group.length > 1 ? (
              <p>
                {cause} ({group.length})
              </p>
            ) : null}
            {group.slice(0, 3).map((row) => render(row))}
            {group.length > 3 ? (
              <details>
                <summary>
                  More {cause.toLowerCase()} ({group.length - 3})
                </summary>
                {group.slice(3).map((row) => render(row))}
              </details>
            ) : null}
          </section>
        ))}
      {!historical && excluded.length ? (
        <details>
          <summary>Historical / unmonitored evidence ({excluded.length})</summary>
          {excluded.map((row) => render(row, true))}
        </details>
      ) : null}
    </div>
  );
}

function repositoryPriority(repo: BranchHealthSnapshot["repositories"][number]) {
  const rows = currentRepositoryContexts(repo);
  if (rows.some((row) => row.state === "failed" || Object.keys(row.failures).length)) return 0;
  return repo.eligibility.state === "unknown" ||
    repo.error ||
    repo.eventError ||
    rows.some((row) => row.state !== "passed")
    ? 1
    : 2;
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
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [snapshot?.workspaceRoot]);
  const view = describeRemoteCiIndicator({ snapshot, inFlight, lastError });
  const health = branchHealth(snapshot);
  const active =
    health?.repositories
      .filter(
        (repo) =>
          repo.eligibility.state === "unknown" ||
          (repo.eligibility.state === "active" && monitoredRepository(repo)),
      )
      .sort((a, b) => repositoryPriority(a) - repositoryPriority(b)) ?? [];
  const inactive =
    health?.repositories.filter((repo) => repo.eligibility.state === "inactive") ?? [];
  const renderRepository = (repo: BranchHealthSnapshot["repositories"][number]) => (
    <RepositoryDetails
      key={repo.repository}
      repo={repo}
      now={now}
      unavailable={Boolean(view.error) || repo.eligibility.state === "unknown"}
    />
  );
  return (
    <CopyableStatusTooltip
      hint="Remote CI"
      tooltip={view.tooltip}
      content={
        <div className="remote-ci-details">
          <strong>{view.summary}</strong>
          {view.error ? <p>{protectedCoverageCause(view.error)}</p> : null}
          {health?.selectionIncomplete ? <p>Repository selection is still being checked</p> : null}
          {active.slice(0, 3).map(renderRepository)}
          {active.length > 3 ? (
            <details>
              <summary>More repositories ({active.length - 3})</summary>
              {active.slice(3).map(renderRepository)}
            </details>
          ) : null}
          {inactive.length ? (
            <details>
              <summary>Inactive / retained repositories ({inactive.length})</summary>
              {inactive.map((repo) => (
                <RepositoryDetails
                  key={repo.repository}
                  repo={repo}
                  now={now}
                  unavailable={false}
                  historical
                />
              ))}
            </details>
          ) : null}
          {health?.diagnostics?.length ? (
            <details>
              <summary>Enrollment diagnostics ({health.diagnostics.length})</summary>
              <ul>
                {health.diagnostics.map((item, index) => (
                  <li key={`${item.path}:${index}`}>
                    {item.path} · {protectedCoverageCause(item.reason)}
                  </li>
                ))}
              </ul>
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
        aria-description={view.summary}
      >
        <span>{view.label}</span>
      </span>
    </CopyableStatusTooltip>
  );
}
