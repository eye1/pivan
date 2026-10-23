import { useEffect, useRef } from "react";
import { useAppSelector } from "../../../store/hooks";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import { useSchedulerObservations } from "../hooks/useSchedulerObservations";
import { schedulerExecutionDuration } from "../domain/schedulerExecutionDuration";
import "./SchedulerDialog.css";

function timestamp(value: number | null | undefined) {
  return value == null ? "—" : new Date(value).toLocaleString();
}
export function SchedulerDialog({ onClose }: { onClose: () => void }) {
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const { rows, error } = useSchedulerObservations(root);
  const close = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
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
          if (event.key === "Tab") {
            event.preventDefault();
            if (document.activeElement === close.current) list.current?.focus();
            else close.current?.focus();
          }
        }}
      >
        <h2 id="scheduler-title" className="modal-title">
          Scheduler
        </h2>
        {error && <p role="status">{error}</p>}
        <div
          ref={list}
          className="scheduler-list"
          tabIndex={0}
          aria-label="Recurring background jobs"
        >
          {rows.map((row) => (
            <article className="scheduler-job" key={row.id} aria-label={row.label}>
              <div className="scheduler-job-heading">
                <h3>{row.label}</h3>
                <strong>{row.state}</strong>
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
                    {row.state === "Inactive" ? " — no eligible owner active for this scope" : ""}
                  </dd>
                </div>
                {row.running.length > 0 && (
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
                <div>
                  <dt>Latest execution</dt>
                  <dd>
                    {row.latest ? (
                      <>
                        <span
                          className={`scheduler-result scheduler-result--${row.latest.attempt.outcome}`}
                        >
                          {row.latest.attempt.outcome}
                        </span>{" "}
                        · started {timestamp(row.latest.attempt.startedAt)} · executed in{" "}
                        {schedulerExecutionDuration(
                          row.latest.attempt.startedAt,
                          row.latest.attempt.finishedAt,
                        )}
                        {row.latest.instance !== "workspace" && ` · ${row.latest.instance}`}
                      </>
                    ) : row.state === "Unavailable" ? (
                      "Unavailable"
                    ) : (
                      "Never run (no completion observed)"
                    )}
                  </dd>
                </div>
              </dl>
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
                    Failure detail unavailable for this attempt (older observation). Settings may
                    show a newer attempt; compare captured target and start time before attributing
                    it.
                  </p>
                )}
            </article>
          ))}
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
