import { useLayoutEffect, useRef, useState } from "react";
import { describeRemoteCiIndicator } from "../domain/remoteCiIndicator";
import { remoteCiAge } from "../domain/remoteCiFreshness";
import type { ProtectedRepairRun, RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import {
  CopyableStatusTooltip,
  type CopyableStatusTooltipHandle,
} from "../../../components/CopyableStatusTooltip";
import {
  inspectRemoteCiRepair,
  type RemoteCiRepairHandler,
  type RemoteCiRepairInspection,
} from "../../../services/remoteCiRepair";
import { RemoteCiRepairDialog } from "./RemoteCiRepairDialog";
import { useRemoteCiDecisions } from "../hooks/useRemoteCiDecisions";

const TONE_CLASS = {
  success: "workspace-ci-indicator--success",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  unknown: "workspace-ci-indicator--unknown",
} as const;

type RepairSelection = {
  workspaceRoot: string | undefined;
  run: ProtectedRepairRun;
  inspection: Promise<RemoteCiRepairInspection>;
};

export function RemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
  onRepair,
  isRepairRunning,
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
  onRepair?: RemoteCiRepairHandler;
  isRepairRunning?: (run: ProtectedRepairRun) => boolean;
}) {
  const [now, setNow] = useState(Date.now);
  const [selectedRepair, setSelectedRepair] = useState<RepairSelection | null>(null);
  const report = useRef<CopyableStatusTooltipHandle>(null);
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
  const selectedIdentity = selectedRepair && JSON.stringify(selectedRepair.run);
  const activeRepair =
    selectedRepair &&
    view.visible &&
    onRepair &&
    selectedRepair.workspaceRoot === snapshot?.workspaceRoot &&
    view.rows.some((row) =>
      row.runLinks.some((link) => link.repair && JSON.stringify(link.repair) === selectedIdentity),
    )
      ? selectedRepair
      : null;
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Discard invalidated local intent so a later report cannot reopen it.
    if (selectedRepair && !activeRepair) setSelectedRepair(null);
  }, [selectedRepair, activeRepair]);
  useLayoutEffect(() => {
    if (selectedRepair) return report.current?.focusOpener;
  }, [selectedRepair]);

  if (!view.visible) return null;
  return (
    <>
      <CopyableStatusTooltip
        ref={report}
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
                      ? row.runLinks.map(({ label, url, repair: run, declined }) => (
                          <span
                            className="remote-ci-run-entry"
                            key={`${snapshot?.workspaceRoot}:${label}:${url}:${JSON.stringify(run)}`}
                          >
                            <a href={url} target="_blank" rel="noopener noreferrer">
                              {label}
                            </a>
                            {run && onRepair && (
                              <button
                                type="button"
                                className="remote-ci-repair-action"
                                aria-label={`Repair ${run.workflowName}`}
                                aria-haspopup="dialog"
                                disabled={isRepairRunning?.(run)}
                                onClick={() => {
                                  const inspection = inspectRemoteCiRepair(run);
                                  report.current?.dismiss();
                                  setSelectedRepair({
                                    workspaceRoot: snapshot?.workspaceRoot,
                                    run,
                                    inspection,
                                  });
                                }}
                              >
                                Repair
                              </button>
                            )}
                            {declined && (
                              <span className="remote-ci-declined">
                                No repair needed: {declined}
                              </span>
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
      {activeRepair && onRepair && (
        <RemoteCiRepairDialog
          run={activeRepair.run}
          pendingInspection={activeRepair.inspection}
          onRepair={onRepair}
          onClose={() => setSelectedRepair(null)}
        />
      )}
    </>
  );
}
