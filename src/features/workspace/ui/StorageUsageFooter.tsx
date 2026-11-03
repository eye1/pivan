import { useAppSelector } from "../../../store/hooks";

const ROWS = [
  "Main repos",
  "Worktrees",
  "Task files and content",
  "Artifacts",
  "Scratches — disposable",
  "Scratches — evidence",
] as const;
const SCOPE =
  "Main repos and worktrees cover all admitted checkouts in Pivan’s configured roots, across workspaces. Task files/content (epics/), artifacts/ and scratches (tmp/) cover only the selected workspace. Evidence includes default, legacy, orphan, unclassified and recovery-held scratch; only currently verified allocations are disposable. Local allocated-block estimates include dependencies/builds, deduplicate physical hard links and never follow aliases. APFS clones/snapshots may share blocks: these numbers are not exclusive or reclaimable space. Read-only initial observation, then five minutes after completion; scans may be partial.";

function formatAllocated(bytes: number | null): string {
  if (bytes === null || !Number.isSafeInteger(bytes) || bytes < 0) return "Unavailable";
  if (bytes === 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toLocaleString(undefined, { maximumFractionDigits: index ? 1 : 0 })} ${units[index]}`;
}

export function StorageUsageFooter() {
  const root = useAppSelector((state) => state.workspace.summary?.root);
  const facts = useAppSelector((state) => state.workspace.storageUsage);
  if (!root) return null;
  const snapshot = facts?.snapshot?.workspaceRoot === root ? facts.snapshot : null;
  const observed = snapshot?.observedAt;
  const hasObservation = observed !== null && observed !== undefined;
  const stale = Boolean(facts?.error || snapshot?.stale);
  const partial = snapshot?.categories.some((row) => row.status !== "complete");
  const status =
    facts?.error && !hasObservation
      ? "Unavailable"
      : !hasObservation
        ? "Measuring…"
        : stale
          ? "Stale estimate"
          : partial
            ? "Partial estimate"
            : snapshot?.refreshing
              ? "Refreshing…"
              : "Allocated estimate";
  const detail = [
    facts?.error,
    snapshot?.error,
    hasObservation
      ? `Observed ${new Date(observed).toLocaleString()}; scan ${snapshot?.durationMs} ms`
      : "Waiting for the initial scheduled observation",
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <section className="storage-usage-footer" aria-label="Storage usage estimates">
      <div className="storage-usage-heading">
        <span title={detail}>{status}</span>
        <span
          className="storage-scope-help"
          tabIndex={0}
          role="note"
          aria-label={SCOPE}
          title={SCOPE}
        >
          ⓘ
        </span>
      </div>
      <dl>
        {ROWS.map((label, index) => {
          const row = hasObservation ? snapshot?.categories[index] : undefined;
          const value = row
            ? formatAllocated(row.allocatedBytes)
            : facts?.error
              ? "Unavailable"
              : "—";
          const incomplete = row && row.status !== "complete";
          return (
            <div className="storage-usage-row" key={label}>
              <dt>{label}</dt>
              <dd
                title={
                  incomplete
                    ? `${row.status}; ${row.issues} bounded measurement issues. ${detail}`
                    : detail
                }
              >
                {value}
                {incomplete && row.allocatedBytes !== null ? " *" : ""}
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="storage-usage-updated" title={detail}>
        {hasObservation
          ? `Observed ${new Date(observed).toLocaleTimeString()}`
          : "Initial observation pending"}
        {partial && hasObservation ? " · * incomplete" : ""}
      </div>
    </section>
  );
}
