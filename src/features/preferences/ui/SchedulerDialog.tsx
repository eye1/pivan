import { useEffect, useRef, useState } from "react";
import { useAppSelector } from "../../../store/hooks";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import {
  STORAGE_CAPACITY_KEYS,
  storageCacheWarning,
  storageExecutionLabel,
  type JobObservation,
  type RetentionFailure,
  type StorageCapacity,
  type projectSchedulerRows,
} from "../../../shared/schedulerObservations";
import { useSchedulerObservations } from "../hooks/useSchedulerObservations";
import { schedulerExecutionDuration } from "../domain/schedulerExecutionDuration";
import "./SchedulerDialog.css";

type SchedulerRow = ReturnType<typeof projectSchedulerRows>[number];
const HIDDEN_JOB_IDS = new Set<SchedulerRow["id"]>([
  "session-liveness",
  "memory",
  "task-reconcile",
]);
const CAPACITY_PROBLEMS = {
  "directory-identities-full": "The workspace-wide limit for directories was reached",
  "shared-identities-full": "The workspace-wide limit for shared files was reached",
  "shared-memberships-full": "The workspace-wide limit for shared-file entries was reached",
} as const;
const STORAGE_CAUSES = {
  ...CAPACITY_PROBLEMS,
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
  "catalog-error": "Folder listing did not finish",
  "folder-count-bound": "Too many folders to list for storage estimates",
  "task-index-bound": "Too many task paths to check storage refresh ages",
  "cache-invalid": "Invalid derived checkpoint rejected",
} as const;
const FOLDER_PROBLEMS = new Map([
  ["resource-bound", "too large for the scan"],
  ["depth-bound", "too many nested folders"],
  ["numeric-overflow", "size exceeds the supported range"],
  ["unsafe-or-unreadable", "unreadable or unsafe to scan"],
  ["unsafe-descendant", "unsafe to scan"],
  ["overlapping-root", "overlaps another folder being measured"],
  ["device-changed", "storage device changed"],
  ["filesystem-changed", "kept changing during the scan"],
  ["io-error", "still could not be read"],
]);
function storageCapacityProblem(cause: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(CAPACITY_PROBLEMS, cause)
    ? CAPACITY_PROBLEMS[cause as keyof typeof CAPACITY_PROBLEMS]
    : undefined;
}
function timestamp(value: number | null | undefined) {
  return value == null ? "—" : new Date(value).toLocaleString();
}
function Completion({
  attempt,
  instance,
  storage = false,
}: {
  attempt: NonNullable<JobObservation["latest"]>;
  instance: string;
  storage?: boolean;
}) {
  const storageLabel = storage ? storageExecutionLabel(attempt) : null;
  return (
    <>
      <span
        className={`scheduler-result scheduler-result--${attempt.outcome ?? "unavailable"}${storageLabel ? " scheduler-result--storage-label" : ""}`}
      >
        {storageLabel ?? attempt.outcome ?? "unavailable"}
      </span>{" "}
      · started {timestamp(attempt.startedAt)} · executed in{" "}
      {schedulerExecutionDuration(attempt.startedAt, attempt.finishedAt)}
      {instance !== "workspace" && ` · ${instance}`}
    </>
  );
}
function StorageSummary({ attempt }: { attempt: JobObservation["latest"] }) {
  const detail = attempt?.storageUsage;
  const refresh = detail?.refresh;
  if (!detail || !refresh)
    return <p>Storage detail unavailable for this attempt (older or missing observation).</p>;
  const problem = refresh.warningCause && FOLDER_PROBLEMS.get(refresh.warningCause);
  const capacityProblem = refresh.warningCause && storageCapacityProblem(refresh.warningCause);
  return (
    <div className="scheduler-storage-summary">
      <p>
        {refresh.refreshed.toLocaleString()} {refresh.refreshed === 1 ? "folder" : "folders"}{" "}
        measured, {refresh.reused.toLocaleString()} reused.
      </p>
      {attempt?.outcome === "failure" && (
        <p className="scheduler-attention">{STORAGE_CAUSES[detail.cause]}.</p>
      )}
      {refresh.pending > 0 && (
        <p>
          {refresh.pending.toLocaleString()}{" "}
          {refresh.pending === 1 ? "folder waits" : "folders wait"} for the next run.
        </p>
      )}
      {refresh.warned > 0 && (
        <p className="scheduler-attention">
          {refresh.warned.toLocaleString()} {refresh.warned === 1 ? "folder" : "folders"} can’t be
          measured{problem ? `: ${problem}` : ""}. {capacityProblem && `${capacityProblem}. `}Sizes
          are missing or out of date.
        </p>
      )}
      {storageCacheWarning(refresh) && (
        <p className="scheduler-attention">Sizes were not saved to disk.</p>
      )}
    </div>
  );
}
const CAPACITY_LABELS = {
  folders: "Folders",
  directories: "Directories",
  sharedFiles: "Shared files",
  sharedEntries: "Shared-file entries",
} as const;
function CapacityLine({ capacity }: { capacity: StorageCapacity | undefined }) {
  if (!capacity) return null;
  return (
    <p>
      Capacity:
      {STORAGE_CAPACITY_KEYS.map((key, index) => {
        const { used, limit } = capacity[key];
        return (
          <span key={key} className="scheduler-capacity-count">
            {index === 0 ? " " : " · "}
            {CAPACITY_LABELS[key]} {used.toLocaleString()} / {limit.toLocaleString()}
          </span>
        );
      })}
    </p>
  );
}
const CLEANUP_RESOURCES = {
  scratch: "scratch",
  worktree: "worktree",
  "worktree-registration": "worktree registration",
  "origin-branch": "remote branch",
} as const;
const CLEANUP_CAUSES = new Map([
  ["permission", "a file is locked or not permitted"],
  ["timeout", "timed out"],
  ["server-refused", "the server refused deletion"],
]);
function cleanupFailureLine(detail: RetentionFailure | undefined): string | null {
  if (!detail) return null;
  if (detail.sweepError === "timeout") return "Cleanup timed out before it could finish.";
  if (detail.sweepError === "helper-error")
    return "Cleanup could not finish because its helper failed.";
  const parts: string[] = [];
  if (detail.failedCount > 0) {
    const items = detail.items.map(
      ({ taskId, resource, cause }) =>
        `${taskId} ${CLEANUP_RESOURCES[resource]} (${CLEANUP_CAUSES.get(cause) ?? "reason unavailable"})`,
    );
    parts.push(
      `Could not delete ${detail.failedCount.toLocaleString()} ${detail.failedCount === 1 ? "item" : "items"}${items.length ? `: ${items.join(", ")}` : ""}.`,
    );
  }
  if (detail.systemTempErrors > 0) {
    parts.push(
      `System temp cleanup hit ${detail.systemTempErrors.toLocaleString()} ${detail.systemTempErrors === 1 ? "error" : "errors"}.`,
    );
  }
  return parts.join(" ");
}
function JobRow({ row }: { row: SchedulerRow }) {
  const [storageExpanded, setStorageExpanded] = useState(false);
  const cleanupFailure =
    row.id === "retention" && row.latest?.attempt.outcome === "failure"
      ? cleanupFailureLine(row.latest.attempt.retentionFailure)
      : null;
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
          <dt>Active instances</dt>
          <dd>
            {row.activeCount}
            {row.activeCount === 0 ? " — no eligible owner active for this scope" : ""}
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
              <Completion
                attempt={row.latest.attempt}
                instance={row.latest.instance}
                storage={row.id === "storage-usage"}
              />
            ) : row.state === "Unavailable" ? (
              "Unavailable"
            ) : (
              "Never run (no completion observed)"
            )}
          </dd>
        </div>
      </dl>
      {cleanupFailure && <p>{cleanupFailure}</p>}
      {row.id === "storage-usage" && <StorageSummary attempt={row.latest?.attempt ?? null} />}
      {row.id === "storage-usage" && (
        <div>
          <button
            className="scheduler-disclosure"
            aria-expanded={storageExpanded}
            aria-controls="storage-diagnostics"
            onClick={() => setStorageExpanded(!storageExpanded)}
          >
            Storage diagnostics
          </button>
          <div id="storage-diagnostics" hidden={!storageExpanded}>
            <CapacityLine capacity={row.latest?.attempt.storageUsage?.refresh?.capacity} />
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
                  ;{" "}
                  {row.latest.attempt.storageUsage.refresh?.capacity
                    ? `${row.latest.attempt.storageUsage.unresolvedShared.toLocaleString()} unresolved shared identities`
                    : `${row.latest.attempt.storageUsage.sharedInodes.toLocaleString()} shared identities, ${row.latest.attempt.storageUsage.unresolvedShared.toLocaleString()} unresolved`}
                  .
                  {row.latest.attempt.storageUsage.refresh && (
                    <>
                      {" "}
                      {row.latest.attempt.storageUsage.refresh.mode}:{" "}
                      {!row.latest.attempt.storageUsage.refresh.capacity &&
                        `${row.latest.attempt.storageUsage.refresh.discovered} roots; `}
                      {row.latest.attempt.storageUsage.refresh.refreshed} refreshed,{" "}
                      {row.latest.attempt.storageUsage.refresh.reused} reused,{" "}
                      {row.latest.attempt.storageUsage.refresh.removed} removed,{" "}
                      {row.latest.attempt.storageUsage.refresh.pending} pending,{" "}
                      {row.latest.attempt.storageUsage.refresh.failed} failed (
                      {row.latest.attempt.storageUsage.refresh.warned}{" "}
                      {row.latest.attempt.storageUsage.refresh.warned === 1
                        ? "warning"
                        : "warnings"}
                      ), {row.latest.attempt.storageUsage.refresh.deferred} lifecycle hints
                      deferred. Cache: {row.latest.attempt.storageUsage.refresh.cacheState}.
                      {row.latest.attempt.storageUsage.refresh.cacheError &&
                        ` Persistence cause: ${row.latest.attempt.storageUsage.refresh.cacheError}.`}
                      {row.latest.attempt.storageUsage.refresh.cacheWriteError &&
                        " Cache write failed; measurements remain memory-only."}
                      {row.latest.attempt.storageUsage.refresh.diagnostics.map((diagnostic) => (
                        <span key={diagnostic.rootId}>
                          {" "}
                          {diagnostic.rootId}:{" "}
                          {storageCapacityProblem(diagnostic.cause) ?? diagnostic.cause}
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
          {rows
            .filter((row) => !HIDDEN_JOB_IDS.has(row.id))
            .map((row) => (
              <JobRow row={row} key={row.id} />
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
