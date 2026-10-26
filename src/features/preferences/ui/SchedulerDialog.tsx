import { useEffect, useRef, useState } from "react";
import { useAppSelector } from "../../../store/hooks";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import {
  projectSessionMaintenance,
  type JobObservation,
  type projectSchedulerRows,
} from "../../../shared/schedulerObservations";
import { useSchedulerObservations } from "../hooks/useSchedulerObservations";
import { schedulerExecutionDuration } from "../domain/schedulerExecutionDuration";
import "./SchedulerDialog.css";

type SchedulerRow = ReturnType<typeof projectSchedulerRows>[number];
function timestamp(value: number | null | undefined) {
  return value == null ? "—" : new Date(value).toLocaleString();
}
function Completion({
  attempt,
  instance,
}: {
  attempt: JobObservation["latest"];
  instance: string;
}) {
  return attempt ? (
    <>
      <span className={`scheduler-result scheduler-result--${attempt.outcome}`}>
        {attempt.outcome}
      </span>{" "}
      · started {timestamp(attempt.startedAt)} · executed in{" "}
      {schedulerExecutionDuration(attempt.startedAt, attempt.finishedAt)}
      {instance !== "workspace" && ` · ${instance}`}
    </>
  ) : (
    <>Never run (no completion observed)</>
  );
}
function JobRow({ row, summary }: { row: SchedulerRow; summary?: string }) {
  return (
    <article className="scheduler-job" aria-label={row.label}>
      <div className="scheduler-job-heading">
        <h3>{row.label}</h3>
        <strong>{summary ?? row.state}</strong>
      </div>
      <p>{row.description}</p>
      <dl>
        <div>
          <dt>Cadence / trigger</dt>
          <dd>{row.schedule}</dd>
        </div>
        <div>
          <dt>Active instances</dt>
          <dd>
            {row.activeCount}
            {row.activeCount === 0 ? " — no eligible owner active for this scope" : ""}
          </dd>
        </div>
        {!summary && row.running.length > 0 && (
          <div>
            <dt>Current run</dt>
            <dd>
              {row.running
                .slice(0, 4)
                .map((cell) => `${cell.instance}: ${timestamp(cell.current?.startedAt)}`)
                .join("; ")}
            </dd>
          </div>
        )}
        {!summary && (
          <div>
            <dt>Latest execution</dt>
            <dd>
              {row.latest ? (
                <Completion attempt={row.latest.attempt} instance={row.latest.instance} />
              ) : row.state === "Unavailable" ? (
                "Unavailable"
              ) : (
                "Never run (no completion observed)"
              )}
            </dd>
          </div>
        )}
      </dl>
      {summary &&
        (row.instances.length ? (
          row.instances.map((cell) => (
            <dl className="scheduler-session-instance" key={cell.instance}>
              <div>
                <dt>Session / owner</dt>
                <dd>
                  {cell.instance} · {cell.active ? "Active" : "Inactive"}
                </dd>
              </div>
              <div>
                <dt>Cadence / trigger</dt>
                <dd>{cell.schedule}</dd>
              </div>
              <div>
                <dt>Current run</dt>
                <dd>{cell.current ? `Started ${timestamp(cell.current.startedAt)}` : "None"}</dd>
              </div>
              <div>
                <dt>Latest execution</dt>
                <dd>
                  <Completion attempt={cell.latest} instance={cell.instance} />
                </dd>
              </div>
            </dl>
          ))
        ) : (
          <p>Never run (no completion observed)</p>
        ))}
      {row.id === "artifact-backup" && row.latest?.attempt.artifactBackup && (
        <p className="scheduler-attempt-detail">
          Backup attempt {row.latest.attempt.artifactBackup.runId} →{" "}
          {row.latest.attempt.artifactBackup.target}.
          {row.latest.attempt.artifactBackup.error
            ? ` ${row.latest.attempt.artifactBackup.error} Previous verified success is separate; partial remote effects may remain.`
            : " See Settings for target-bound last verified success; a no-files result is not verified backup success."}
        </p>
      )}
      {row.id === "artifact-backup" &&
        row.latest?.attempt.outcome === "failure" &&
        !row.latest.attempt.artifactBackup && (
          <p>
            Failure detail unavailable for this attempt (older observation). Settings may show a
            newer attempt; compare captured target and start time before attributing it.
          </p>
        )}
    </article>
  );
}
export function SchedulerDialog({ onClose }: { onClose: () => void }) {
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const { rows, error } = useSchedulerObservations(root);
  const group = projectSessionMaintenance(rows);
  // Single-surface disclosure mechanics only; observations remain the sole fact owner.
  const [expanded, setExpanded] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  useModalEscapeClose(onClose);
  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <section
        className="modal-card scheduler-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="scheduler-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== "Tab") return;
          const controls = Array.from(
            event.currentTarget.querySelectorAll<HTMLElement>(
              "button:not(:disabled), [tabindex='0']",
            ),
          );
          const index = controls.indexOf(document.activeElement as HTMLElement);
          const next = event.shiftKey
            ? (index - 1 + controls.length) % controls.length
            : (index + 1) % controls.length;
          event.preventDefault();
          controls[next]?.focus();
        }}
      >
        <h2 id="scheduler-title" className="modal-title">
          Scheduler
        </h2>
        {error && <p role="status">{error}</p>}
        <div className="scheduler-list" tabIndex={0} aria-label="Recurring background jobs">
          {rows.map((row) => {
            if (row.id === "session-liveness") return null;
            if (row.id !== "session-receipts") return <JobRow row={row} key={row.id} />;
            return (
              <article
                className="scheduler-job scheduler-maintenance"
                key="session-maintenance"
                aria-label="Session maintenance"
              >
                <div className="scheduler-job-heading">
                  <h3>
                    <button
                      className="scheduler-disclosure"
                      aria-expanded={expanded}
                      aria-controls="session-maintenance-checks"
                      onClick={() => setExpanded(!expanded)}
                    >
                      <span aria-hidden="true">{expanded ? "▾" : "▸"}</span> Session maintenance
                    </button>
                  </h3>
                  <strong>
                    {group.runningCount
                      ? `Running (${group.runningCount})`
                      : group.activeCount
                        ? `${group.activeCount} active`
                        : "Inactive"}
                    {" · "}
                    <span className={group.failureCount ? "scheduler-result--failure" : undefined}>
                      {group.failureCount} retained failures
                    </span>
                  </strong>
                </div>
                <p>
                  Independent session checks; results are retained per session, not combined health.
                </p>
                {group.checks.map((check) => (
                  <p key={check.id}>
                    {check.label}: {check.summary}
                  </p>
                ))}
                <div id="session-maintenance-checks" hidden={!expanded}>
                  {expanded &&
                    group.checks.map((check) => (
                      <JobRow key={check.id} row={check} summary={check.summary} />
                    ))}
                </div>
              </article>
            );
          })}
        </div>
        <div className="artifact-actions modal-actions">
          <button ref={close} className="secondary-button compact-button" onClick={onClose}>
            Close
          </button>
        </div>
      </section>
    </div>
  );
}
