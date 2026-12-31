import { useLayoutEffect, useState } from "react";
import { describeRemoteCiIndicator } from "../domain/remoteCiIndicator";
import { remoteCiAge } from "../domain/remoteCiFreshness";
import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import {
  CopyableStatusTooltip,
  StatusDetailsAction,
} from "../../../components/CopyableStatusTooltip";
import { useRemoteCiDecisions } from "../hooks/useRemoteCiDecisions";

const TONE_CLASS = {
  success: "workspace-ci-indicator--success",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  unknown: "workspace-ci-indicator--unknown",
} as const;

export function RemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
  onOpenRepairTask,
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
  onOpenRepairTask?: (taskPath: string) => void;
}) {
  const [now, setNow] = useState(Date.now);
  const decisions = useRemoteCiDecisions(snapshot);
  const view = describeRemoteCiIndicator({
    decisions,
    snapshot,
    inFlight,
    lastError,
    time: { now, parse: Date.parse },
  });
  const needsClock = view.visible || view.timeDependent;
  useLayoutEffect(() => {
    if (!needsClock) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Refresh the external clock before newly visible facts paint; waiting for the interval would misclassify freshness.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, [needsClock, snapshot, lastError]);
  if (!view.visible) return null;
  return (
    <CopyableStatusTooltip
      hint="Remote CI"
      tooltip={view.tooltip}
      content={
        <div className="remote-ci-details">
          <strong>{view.summary}</strong>
          <ul className="remote-ci-report">
            {view.rows.map((row) => (
              <li className="remote-ci-branch" key={`${row.repository}:${row.branch}`}>
                <strong>{row.repository}</strong>
                <span>
                  {row.branch ?? "—"} · {row.result}
                </span>
                <span>
                  Last checked:{" "}
                  {row.checkedAt ? (
                    <time
                      dateTime={row.checkedAt}
                      title={row.checkedAt}
                      aria-label={`Last checked: ${row.checkedAt}`}
                    >
                      {remoteCiAge(Date.parse(row.checkedAt), now)}
                    </time>
                  ) : (
                    "—"
                  )}
                </span>
                <span className="remote-ci-run-links">
                  {row.runLinks.length
                    ? row.runLinks.map(({ label, url, declined, repair }) => (
                        <span className="remote-ci-run-entry" key={`${label}:${url}`}>
                          <a href={url} target="_blank" rel="noopener noreferrer">
                            {label}
                          </a>
                          {repair ? (
                            <span className="remote-ci-run-decision">
                              Repair:{" "}
                              {onOpenRepairTask ? (
                                <StatusDetailsAction
                                  role="link"
                                  className="remote-ci-task-link"
                                  onClick={() => onOpenRepairTask(repair.taskPath)}
                                >
                                  {repair.taskId}
                                </StatusDetailsAction>
                              ) : (
                                repair.taskId
                              )}
                            </span>
                          ) : (
                            declined && (
                              <span className="remote-ci-run-decision">
                                No repair needed: {declined}
                              </span>
                            )
                          )}
                        </span>
                      ))
                    : "—"}
                </span>
              </li>
            ))}
          </ul>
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
