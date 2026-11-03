import { useAppSelector } from "../../../store/hooks";

const ROWS = [
  [
    "Main repos",
    "All admitted checkouts in Pivan’s configured repository root, across workspaces.",
  ],
  ["Worktrees", "All admitted checkouts in Pivan’s configured worktree root, across workspaces."],
  ["Task files and content", "Selected workspace epics/ only."],
  ["Artifacts", "Selected workspace artifacts/ only."],
  [
    "Scratches — disposable",
    "Selected workspace tmp/: only currently verified disposable allocations.",
  ],
  [
    "Scratches — evidence",
    "Selected workspace tmp/: default, legacy, orphan, unclassified and recovery-held data; conservative fallback when proof is unavailable.",
  ],
] as const;
const REASONS: Record<string, string> = {
  "time-budget": "60-second traversal limit",
  "entry-budget": "Entry limit",
  "depth-bound": "Depth limit",
  "unsafe-or-unreadable": "Unsafe or unreadable path",
  "numeric-overflow": "Allocation exceeds safe numeric range",
  "proof-unavailable-or-incomplete": "Disposable proof unavailable or incomplete",
  "scratch-split-incomplete": "Scratch split incomplete",
  "shared-links-unresolved": "Unresolved shared hard-link blocks omitted",
  cancelled: "Observation cancelled",
};

function validBytes(bytes: number | null | undefined): bytes is number {
  return bytes !== null && bytes !== undefined && Number.isSafeInteger(bytes) && bytes >= 0;
}
function formatAllocated(bytes: number): string {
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
  const stale = Boolean(facts?.error || snapshot?.stale);
  const rows = ROWS.map(([label, hint], index) => {
    const row = snapshot?.categories[index];
    // Native row timestamps are authoritative. Legacy partial initialized zeros are unknown.
    const observed =
      row?.observedAt === undefined
        ? row?.status === "complete" || (validBytes(row?.allocatedBytes) && row.allocatedBytes > 0)
          ? snapshot?.observedAt
          : null
        : row.observedAt;
    const known = observed !== null && observed !== undefined && validBytes(row?.allocatedBytes);
    const partial = row?.status === "partial";
    const retained = Boolean(row?.retained);
    const old = stale || retained || Boolean(row?.stale);
    const reasons = (row?.reasons ?? []).map(
      (reason) => REASONS[reason] ?? "Incomplete observation",
    );
    const value = known && row ? formatAllocated(row.allocatedBytes!) : "Not measured";
    const quality = !known
      ? "Unknown"
      : retained
        ? "Retained"
        : old
          ? "Stale"
          : partial
            ? "Partial"
            : "Measured";
    const time = known ? new Date(observed).toLocaleTimeString() : null;
    const detail = [
      hint,
      known
        ? `${quality}${partial ? " lower bound" : ""}; observed ${new Date(observed).toLocaleString()}`
        : "No usable measurement yet",
      row?.attemptedAt
        ? `Last attempt ${new Date(row.attemptedAt).toLocaleString()}: ${row.attemptStatus}`
        : null,
      ...reasons,
      facts?.error,
    ]
      .filter(Boolean)
      .join(". ");
    return {
      label,
      hint,
      row,
      known,
      partial,
      old,
      retained,
      value,
      quality,
      time,
      reasons,
      detail,
    };
  });
  const scale = Math.max(0, ...rows.map(({ known, row }) => (known ? row!.allocatedBytes! : 0)));
  const hasObservation = rows.some((row) => row.known);
  const incomplete = rows.some((row) => !row.known || row.partial || row.retained);
  const status =
    stale && hasObservation
      ? "Stale estimate"
      : snapshot?.refreshing
        ? hasObservation
          ? "Refreshing…"
          : "Measuring…"
        : facts?.error && !hasObservation
          ? "Unavailable"
          : !hasObservation
            ? snapshot?.observedAt
              ? "Not measured"
              : "Measuring…"
            : incomplete
              ? "Partial estimate"
              : "Allocated estimate";
  return (
    <section className="storage-usage-footer" aria-label="Storage usage estimates">
      <div className="storage-usage-heading">{status}</div>
      <dl>
        {rows.map(({ label, row, known, partial, old, value, quality, time, detail }) => (
          <div className="storage-usage-row" key={label}>
            <dt>
              <span>{label}</span>
              <small>
                {quality}
                {time ? ` · ${time}` : ""}
              </small>
            </dt>
            <dd aria-label={`${label}: ${value}. ${detail}`} title={detail}>
              <span
                className={`storage-usage-track${known ? "" : " storage-usage-unknown"}${old || partial ? " storage-usage-incomplete" : ""}`}
                aria-hidden="true"
              >
                <span
                  className="storage-usage-fill"
                  style={{
                    width: `${known && scale > 0 ? (row!.allocatedBytes! / scale) * 100 : 0}%`,
                  }}
                />
              </span>
              <span className="storage-usage-value">
                {value}
                {known && partial ? " *" : ""}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <details className="storage-usage-help">
        <summary>About these estimates</summary>
        <p>
          Bars share one linear scale: the largest displayed reading fills its track. Not disk
          capacity. Mixed-age readings are not one current total.
        </p>
        <p>
          Allocated blocks include dependencies/builds, deduplicate physical hard links and never
          follow aliases. Incomplete scans omit unresolved shared-link blocks. APFS clones/snapshots
          may share blocks: not exclusive or reclaimable space.
        </p>
        <p>
          Read-only observation initially, then five minutes after completion. Partial means a lower
          bound; retained means an earlier reading survived an incomplete attempt. Scheduled refresh
          continues, without a repair guarantee.
        </p>
        <ul>
          {rows.map(({ label, detail }) => (
            <li key={label}>
              <strong>{label}:</strong> {detail}
            </li>
          ))}
        </ul>
      </details>
      <div className="storage-usage-updated">
        {hasObservation ? "Per-row observation times" : "Awaiting usable measurements"}
        {incomplete && hasObservation ? " · * incomplete" : ""}
      </div>
    </section>
  );
}
