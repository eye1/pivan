import { describeRemoteCiIndicator } from "../domain/remoteCiIndicator";
import {
  branchHealth,
  branchStateLabel,
  branchCiLink,
  retainedBranchFailures,
} from "../domain/branchHealth";
import type { BranchCiOutcome, RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";

const TONE_CLASS = {
  success: "workspace-ci-indicator--success",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  unknown: "workspace-ci-indicator--unknown",
} as const;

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

export function RemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
}) {
  const view = describeRemoteCiIndicator({ snapshot, inFlight, lastError });
  const health = branchHealth(snapshot);
  return (
    <CopyableStatusTooltip
      hint="Protected-branch CI"
      tooltip={view.tooltip}
      content={
        <div className="remote-ci-details">
          <strong>{view.summary}</strong>
          {view.error ? <p>{view.error}</p> : null}
          {health?.diagnostics?.length ? (
            <details>
              <summary>Enrollment diagnostics</summary>
              <ul>
                {health.diagnostics.map((item) => (
                  <li key={item.path}>
                    {item.path} · {item.reason}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          {health?.repositories.map((repo) => (
            <div key={repo.repository}>
              <p>
                <strong>{repo.repository}</strong>
                {repo.error ? ` · ${repo.error}` : ""}
              </p>
              {Object.values(repo.branches).map((row) => (
                <div className="remote-ci-branch" key={row.branch}>
                  <strong>
                    {row.branch} · {branchStateLabel(row, Boolean(view.error))}
                  </strong>
                  <p>
                    {branchCiLink(row.commitUrl) ? (
                      <a href={row.commitUrl} target="_blank" rel="noopener noreferrer">
                        {row.revision?.slice(0, 12)}
                      </a>
                    ) : (
                      "Revision unavailable"
                    )}
                    {row.checkedAt ? ` · last checked ${row.checkedAt}` : " · not checked"}
                  </p>
                  {row.error && row.error !== repo.error ? <p>{row.error}</p> : null}
                  {view.error || row.state === "unavailable" ? <p>Last observed results</p> : null}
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
                          <OutcomeRow
                            key={`${outcome.scope}:${outcome.revision}:${outcome.runId}:${outcome.attempt}:${index}`}
                            outcome={outcome}
                            historical
                          />
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </div>
              ))}
            </div>
          ))}
          {health ? <p>Observed {health.checkedAt}</p> : null}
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
