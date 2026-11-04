import { useEffect, useRef, useState } from "react";
import { useAppSelector } from "../../../store/hooks";
import { selectMaintenanceSessionLabels } from "../../../store/selectors/harnessSelectors";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import {
  projectSessionMaintenance,
  storageExecutionLabel,
  type JobObservation,
  type projectSchedulerRows,
} from "../../../shared/schedulerObservations";
import { useSchedulerObservations } from "../hooks/useSchedulerObservations";
import { schedulerExecutionDuration } from "../domain/schedulerExecutionDuration";
import "./SchedulerDialog.css";

type SchedulerRow = ReturnType<typeof projectSchedulerRows>[number];
const STORAGE_CAUSES = {
  complete: "Verified coverage complete",
  "verification-pending": "Metadata verification pending",
  "coverage-pending": "Estimated coverage in progress",
  "entry-budget": "Entry limit; continuation retained",
  "time-budget": "Time limit; continuation retained",
  "filesystem-changed": "Filesystem changed; coverage invalidated",
  "proof-changed": "Scratch proof changed; coverage invalidated",
  "unsafe-or-unreadable": "Unsafe or unreadable input",
  "resource-bound": "Retained resource limit",
  "depth-bound": "Directory depth limit",
  "numeric-overflow": "Allocation overflow",
  "proof-unavailable-or-incomplete": "Scratch proof unavailable or incomplete",
  cancelled: "Cancelled",
  "no-work": "No roots due; reused measurements keep their original ages",
  "unsafe-descendant": "Unsafe descendant isolated; other roots continue",
  "overlapping-root": "Overlapping physical roots rejected",
  "device-changed": "Physical device changed",
  "io-error": "Filesystem I/O error; safe readings retained",
  "catalog-error": "Catalog incomplete",
  "cache-invalid": "Invalid derived checkpoint rejected",
} as const;
function timestamp(value: number | null | undefined) {
  return value == null ? "—" : new Date(value).toLocaleString();
}
function Completion({
  attempt,
  instance,
  storage = false,
}: {
  attempt: JobObservation["latest"];
  instance: string;
  storage?: boolean;
}) {
  return attempt ? (
    <>
      <span className={`scheduler-result scheduler-result--${attempt.outcome ?? "unavailable"}`}>
        {(storage ? storageExecutionLabel(attempt) : null) ?? attempt.outcome ?? "unavailable"}
      </span>{" "}
      · started {timestamp(attempt.startedAt)} · executed in{" "}
      {schedulerExecutionDuration(attempt.startedAt, attempt.finishedAt)}
      {instance !== "workspace" && ` · ${instance}`}
    </>
  ) : (
    <>Never run (no completion observed)</>
  );
}
function StorageSummary({ attempt }: { attempt: JobObservation["latest"] }) {
  const detail = attempt?.storageUsage;
  const refresh = detail?.refresh;
  if (!detail || !refresh)
    return <p>Storage detail unavailable for this attempt (older or missing observation).</p>;
  const persistenceWarning =
    refresh.cacheWriteError ||
    refresh.cacheError ||
    !["persisted", "loaded", "cold"].includes(refresh.cacheState);
  return (
    <div className="scheduler-storage-summary">
      <p>
        {refresh.refreshed} roots refreshed · {refresh.reused} reused (original measurement times).
      </p>
      <p>
        {refresh.pending > 0
          ? `Coverage pending for ${refresh.pending} roots; later bounded opportunities continue eligible work, without guaranteed convergence.`
          : detail.stage === "complete" && detail.unresolvedShared === 0
            ? "Estimated coverage complete; not an atomic or reclaimable total."
            : "Estimated coverage incomplete; Files may retain older readings."}
      </p>
      {refresh.diagnostics.length > 0 && (
        <p className="scheduler-attention">
          Coverage warning: {refresh.diagnostics.length} retained root/catalog errors reported.{" "}
          {refresh.diagnostics.some((item) => item.cause === "resource-bound") &&
            "Resource limits can persist across retries; failed roots wait their policy-age retry while other eligible roots continue. Inspect stage/limit diagnostics before changing the measured scope."}{" "}
          Details below; up to eight errors shown.
        </p>
      )}
      {detail.unresolvedShared > 0 && (
        <p className="scheduler-attention">
          Shared allocation is uncertain; unresolved blocks are omitted. Participant roots may need
          later co-refresh.
        </p>
      )}
      {persistenceWarning && (
        <p className="scheduler-attention">
          Persistence warning: measurements remain available in memory; the latest checkpoint is not
          confirmed durable.{" "}
          {refresh.cacheError === "cache-payload-bound"
            ? "Payload exceeds the bounded cache; repeated writes of the same content cannot fix it."
            : refresh.cacheError === "cache-serialization"
              ? "Checkpoint encoding failed; inspect supported path/record encoding."
              : refresh.cacheError === "cache-writer-busy"
                ? "Another cache writer holds the lease."
                : "Inspect the cache stage/cause below; unavailable setup may require a later owner restart."}{" "}
          Admitted checkpoint retries back off from five minutes to one hour and do not request a
          scan; any previous valid disk checkpoint is preserved.
        </p>
      )}
    </div>
  );
}
function JobRow({ row }: { row: SchedulerRow }) {
  const [storageExpanded, setStorageExpanded] = useState(false);
  const isQueue = row.id === "task-reconcile";
  const retainedQueueResults = isQueue
    ? row.instances.filter(
        (cell) =>
          cell.latest &&
          cell.latest.outcome !== "success" &&
          !(cell.instance === row.latest?.instance && cell.latest.id === row.latest.attempt.id),
      )
    : [];
  return (
    <article className="scheduler-job" aria-label={row.label}>
      <div className="scheduler-job-heading">
        <h3>{row.label}</h3>
        <strong className={row.state === "Failure" ? "scheduler-result--failure" : undefined}>
          {row.state}
        </strong>
      </div>
      <p>{row.description}</p>
      <dl>
        <div>
          <dt>Cadence / trigger</dt>
          <dd>{row.schedule}</dd>
        </div>
        <div>
          <dt>{isQueue ? "Active reconciliation owners" : "Active instances"}</dt>
          <dd>
            {row.activeCount}
            {row.activeCount === 0 ? " — no eligible owner active for this scope" : ""}
          </dd>
        </div>
        {(isQueue || row.running.length > 0) && (
          <div>
            <dt>{isQueue ? "Current queue check" : "Current run"}</dt>
            <dd>
              {row.running.length
                ? row.running
                    .slice(0, 4)
                    .map((cell) => `${cell.instance}: ${timestamp(cell.current?.startedAt)}`)
                    .join("; ")
                : "No queue check running"}
            </dd>
          </div>
        )}
        <div>
          <dt>{isQueue ? "Latest queue check" : "Latest execution"}</dt>
          <dd>
            {row.latest ? (
              <Completion
                attempt={row.latest.attempt}
                instance={isQueue ? `owner ${row.latest.instance}` : row.latest.instance}
                storage={row.id === "storage-usage"}
              />
            ) : isQueue ? (
              "No completed queue check observed; history unavailable."
            ) : row.state === "Unavailable" ? (
              "Unavailable"
            ) : (
              "Never run (no completion observed)"
            )}
          </dd>
        </div>
        {retainedQueueResults.map((cell) => (
          <div key={cell.instance}>
            <dt>Retained queue check</dt>
            <dd>
              <Completion attempt={cell.latest} instance={`owner ${cell.instance}`} />
              {cell.active ? " · Owner active" : " · Owner inactive"}
            </dd>
          </div>
        ))}
      </dl>
      {isQueue && (
        <p className="scheduler-attempt-detail">
          Owners reconcile requests; they are not active tasks. Queue depth and individual launch
          status are unavailable in these observations. Failure can include an uncertain launch;
          request-specific details are unavailable here. Review retained request/session evidence,
          not a blind retry.
          {row.latest?.attempt.outcome !== "success" &&
            " Earlier successful check times are not retained here."}
        </p>
      )}
      {row.id === "storage-usage" && <StorageSummary attempt={row.latest?.attempt ?? null} />}
      {row.id === "storage-usage" && (
        <div className="scheduler-attempt-detail">
          <button
            className="scheduler-disclosure"
            aria-expanded={storageExpanded}
            aria-controls="storage-diagnostics"
            onClick={() => setStorageExpanded(!storageExpanded)}
          >
            Storage diagnostics
          </button>
          <div id="storage-diagnostics" hidden={!storageExpanded}>
            <p>Raw outcome: {row.latest?.attempt.outcome ?? "unavailable"}.</p>
            <p>
              {row.latest?.attempt.storageUsage ? (
                <>
                  {row.latest.attempt.storageUsage.sampling === "best-effort-v1"
                    ? row.latest.attempt.storageUsage.cause === "complete"
                      ? "Best-effort estimated coverage complete"
                      : row.latest.attempt.storageUsage.cause === "filesystem-changed"
                        ? "Physical boundary changed; unsafe coverage rejected"
                        : STORAGE_CAUSES[row.latest.attempt.storageUsage.cause]
                    : STORAGE_CAUSES[row.latest.attempt.storageUsage.cause]}
                  . Stage: {row.latest.attempt.storageUsage.stage};{" "}
                  {row.latest.attempt.storageUsage.steps.toLocaleString()} work steps this cycle,{" "}
                  {row.latest.attempt.storageUsage.coveredSteps.toLocaleString()}{" "}
                  {row.latest.attempt.storageUsage.refresh
                    ? "in the longest active root cursor"
                    : "in this sweep"}
                  ; {row.latest.attempt.storageUsage.sharedInodes.toLocaleString()} shared
                  identities, {row.latest.attempt.storageUsage.unresolvedShared.toLocaleString()}{" "}
                  unresolved.
                  {row.latest.attempt.storageUsage.refresh && (
                    <>
                      {" "}
                      {row.latest.attempt.storageUsage.refresh.mode}:{" "}
                      {row.latest.attempt.storageUsage.refresh.discovered} roots;{" "}
                      {row.latest.attempt.storageUsage.refresh.refreshed} refreshed,{" "}
                      {row.latest.attempt.storageUsage.refresh.reused} reused,{" "}
                      {row.latest.attempt.storageUsage.refresh.removed} removed,{" "}
                      {row.latest.attempt.storageUsage.refresh.pending} pending,{" "}
                      {row.latest.attempt.storageUsage.refresh.deferred} lifecycle hints deferred.
                      Cache: {row.latest.attempt.storageUsage.refresh.cacheState}.
                      {row.latest.attempt.storageUsage.refresh.cacheError &&
                        ` Persistence cause: ${row.latest.attempt.storageUsage.refresh.cacheError}.`}
                      {row.latest.attempt.storageUsage.refresh.cacheWriteError &&
                        " Cache write failed; measurements remain memory-only."}
                      {row.latest.attempt.storageUsage.refresh.diagnostics.map((diagnostic) => (
                        <span key={diagnostic.rootId}>
                          {" "}
                          {diagnostic.rootId}: {diagnostic.cause}
                          {diagnostic.stage && `; stage ${diagnostic.stage}`}
                          {diagnostic.resourceLimit && `; limit ${diagnostic.resourceLimit}`}.
                        </span>
                      ))}
                    </>
                  )}
                  {row.latest.attempt.storageUsage.churnObserved &&
                    " Descendant churn observed; safe samples retained."}
                  {row.latest.attempt.storageUsage.sampling === "best-effort-v1" &&
                    " Mixed-time allocation samples may include removed entries or miss arrivals and link transitions; not an atomic total or lower bound."}
                  {row.latest.attempt.outcome !== "success" &&
                    " Incomplete coverage is not a complete total; Files may retain older readings."}
                </>
              ) : (
                "Storage detail unavailable for this attempt (older or missing observation)."
              )}
            </p>
          </div>
        </div>
      )}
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
type MaintenanceEntry = ReturnType<typeof projectSessionMaintenance>["review"][number];
function maintenanceLabel(instance: string, labels: Record<string, string>) {
  if (instance.startsWith("[fixture]")) return instance;
  const short = instance.length > 16 ? `${instance.slice(0, 6)}…${instance.slice(-6)}` : instance;
  return labels[instance] ?? `Session context unavailable · ${short}`;
}
function MaintenanceEntry({
  entry,
  labels,
}: {
  entry: MaintenanceEntry;
  labels: Record<string, string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const { cell, check, needsReview } = entry;
  const label = maintenanceLabel(cell.instance, labels);
  const detailId = `maintenance-${encodeURIComponent(entry.key)}`;
  return (
    <div className={`scheduler-session-instance${needsReview ? " scheduler-review" : ""}`}>
      <div className="scheduler-job-heading">
        <span>
          <strong>{label}</strong> · {check.label}
          {needsReview && (
            <strong
              className={
                cell.latest?.outcome === "failure" ? "scheduler-result--failure" : undefined
              }
            >
              {cell.latest?.outcome === "failure"
                ? " · Recorded failure"
                : " · Evidence unavailable"}
            </strong>
          )}
          {cell.current && " · Check running now"}
        </span>
        <button
          className="scheduler-disclosure"
          aria-label={`${expanded ? "Hide details" : "Details"}: ${label} — ${check.label}`}
          aria-expanded={expanded}
          aria-controls={detailId}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Hide details" : "Details"}
        </button>
      </div>
      <div id={detailId} hidden={!expanded}>
        {expanded && (
          <dl>
            <div>
              <dt>Full session ID</dt>
              <dd>{cell.instance}</dd>
            </div>
            <div>
              <dt>Monitoring eligibility</dt>
              <dd>
                {cell.active ? "Eligible owner" : "Owner not eligible"} (not an execution verdict)
              </dd>
            </div>
            <div>
              <dt>Current check</dt>
              <dd>
                {cell.current
                  ? `Running · started ${timestamp(cell.current.startedAt)}`
                  : "No check running"}
              </dd>
            </div>
            <div>
              <dt>Latest completion</dt>
              <dd>
                {cell.latest ? (
                  <Completion attempt={cell.latest} instance="workspace" />
                ) : (
                  "No completed check recorded; history may be absent or reset. Cause and health unknown."
                )}
                {cell.latest?.outcome === "cancelled" &&
                  " · Cancellation reason not recorded (unknown)."}
                {cell.latest?.outcome === "success" &&
                  " · Maintenance check completed successfully; not task success/progress, session responsiveness or overall health."}
                {needsReview &&
                  " · Detailed reason and response deadline unavailable in this snapshot. Review the existing Session diagnostics; this is not a task-failure verdict or recovery control."}
              </dd>
            </div>
          </dl>
        )}
      </div>
    </div>
  );
}
function SessionMaintenance({ rows, loading }: { rows: SchedulerRow[]; loading: boolean }) {
  const labels = useAppSelector(selectMaintenanceSessionLabels);
  const group = projectSessionMaintenance(rows);
  // Surface-only mechanics. Observation refresh never writes navigation or execution intent.
  const [expanded, setExpanded] = useState(false);
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const renderEntry = (entry: MaintenanceEntry) => (
    <MaintenanceEntry key={entry.key} entry={entry} labels={labels} />
  );
  return (
    <article className="scheduler-job scheduler-maintenance" aria-label="Quiet-turn status checks">
      <div className="scheduler-job-heading">
        <h3>
          <button
            className="scheduler-disclosure"
            aria-expanded={expanded}
            aria-controls="session-maintenance-checks"
            onClick={() => setExpanded(!expanded)}
          >
            <span aria-hidden="true">{expanded ? "▾" : "▸"}</span> Quiet-turn status checks
          </button>
        </h3>
        <strong>
          {loading
            ? "Observations loading…"
            : group.running.length
              ? `${group.running.length} status ${group.running.length === 1 ? "check" : "checks"} running`
              : "No status check running"}
        </strong>
      </div>
      {!loading && (
        <p className="scheduler-attention">
          <strong className={group.failureCount ? "scheduler-result--failure" : undefined}>
            {group.failureCount
              ? `${group.failureCount} recorded status-check failures`
              : group.observationCount
                ? "No recorded status-check failures"
                : "No status-check observations recorded"}
          </strong>
          {group.unavailableCount > 0 && ` · ${group.unavailableCount} unavailable results`}
        </p>
      )}
      <p>
        Checks Pi RPC state when a turn appears to be running but has gone quiet. Only a matching
        inactive reply can settle that turn; this never restarts or replays work. These bounded
        observations are not task progress or health. Publication and implementation-handoff
        diagnostics belong to the originating Session, not a recurring Scheduler job.
      </p>
      {group.review.map(renderEntry)}
      {group.running.filter((entry) => !entry.needsReview).map(renderEntry)}
      <div id="session-maintenance-checks" hidden={!expanded}>
        {expanded &&
          group.checks.map((check) => (
            <article
              className="scheduler-check"
              key={check.id}
              aria-label={`${check.label} details`}
            >
              <h4>{check.label}</h4>
              <p>{check.description}</p>
              <dl>
                <div>
                  <dt>Cadence / trigger</dt>
                  <dd>{check.schedule}</dd>
                </div>
              </dl>
              {group.eligible
                .filter((entry) => entry.check.id === check.id && !entry.cell.current)
                .map(renderEntry)}
              {!check.instances.length && (
                <p>
                  {loading
                    ? "Observations loading…"
                    : "No completed check recorded; no owner observations available."}
                </p>
              )}
            </article>
          ))}
      </div>
      <button
        className="scheduler-disclosure scheduler-history-toggle"
        aria-expanded={historyExpanded}
        aria-controls="session-maintenance-history"
        onClick={() => setHistoryExpanded(!historyExpanded)}
      >
        Routine inactive history ({group.history.length})
      </button>
      <div id="session-maintenance-history" hidden={!historyExpanded}>
        {historyExpanded &&
          (group.history.length ? (
            group.history.map(renderEntry)
          ) : (
            <p>No routine inactive history retained.</p>
          ))}
      </div>
    </article>
  );
}
export function SchedulerDialog({ onClose }: { onClose: () => void }) {
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const { rows, error } = useSchedulerObservations(root);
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
          ).filter((control) => !control.closest("[hidden]"));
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
            if (row.id !== "session-liveness") return <JobRow row={row} key={row.id} />;
            return (
              <SessionMaintenance
                key="session-maintenance"
                rows={rows}
                loading={error === "Loading native collection…"}
              />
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
