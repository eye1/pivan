import { useAppSelector } from "../../../store/hooks";

const ROWS = [
  "Main repos",
  "Worktrees",
  "Task files",
  "Artifacts",
  "Disposable scratches",
  "Evidence scratches",
] as const;
const REASONS: Record<string, string> = {
  "time-budget": "Time limit",
  "entry-budget": "Entry limit",
  "depth-bound": "Depth limit",
  "unsafe-or-unreadable": "Unsafe / unreadable",
  "numeric-overflow": "Overflow",
  "proof-unavailable-or-incomplete": "Scratch proof",
  "scratch-split-incomplete": "Scratch split",
  "shared-links-unresolved": "Shared links",
  cancelled: "Cancelled",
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
  const rows = ROWS.map((label, index) => {
    const row = snapshot?.categories[index];
    // Timestamps establish known values internally, never refresh labels or tooltips.
    // Legacy incomplete initialized zeros remain unknown.
    const observed =
      row?.observedAt === undefined
        ? row?.status === "complete" || (validBytes(row?.allocatedBytes) && row.allocatedBytes > 0)
          ? snapshot?.observedAt
          : null
        : row.observedAt;
    const bytes =
      observed !== null && observed !== undefined && validBytes(row?.allocatedBytes)
        ? row.allocatedBytes
        : null;
    const partial = row?.status === "partial";
    const retained = Boolean(row?.retained);
    const old = stale || retained || Boolean(row?.stale);
    const quality =
      bytes === null ? "" : retained ? "Retained" : old ? "Stale" : partial ? "Partial" : "";
    const reasons = (row?.reasons ?? []).map((reason) => REASONS[reason] ?? "Incomplete");
    const value = bytes === null ? "Not measured" : formatAllocated(bytes);
    return { label, bytes, partial, retained, old, quality, reasons, value };
  });
  const scale = Math.max(0, ...rows.map(({ bytes }) => bytes ?? 0));
  const hasObservation = rows.some((row) => row.bytes !== null);
  const incomplete = rows.some((row) => row.bytes === null || row.partial || row.retained);
  const status =
    stale && hasObservation
      ? "Stale"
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
              ? "Partial"
              : "";
  return (
    <section className="storage-usage-footer" aria-label="Storage usage estimates">
      <div className="storage-usage-heading">
        <span>Storage</span>
        <span>{status}</span>
      </div>
      <dl>
        {rows.map(({ label, bytes, partial, old, quality, reasons, value }) => (
          <div className="storage-usage-row" key={label}>
            <dt>
              <span>{label}</span>
              {quality && <small>{quality}</small>}
            </dt>
            <dd aria-label={[`${label}: ${value}`, quality, ...reasons].filter(Boolean).join(", ")}>
              <span
                className={`storage-usage-track${bytes === null ? " storage-usage-unknown" : ""}${old || partial ? " storage-usage-incomplete" : ""}`}
                aria-hidden="true"
              >
                <span
                  className="storage-usage-fill"
                  style={{ width: `${bytes !== null && scale > 0 ? (bytes / scale) * 100 : 0}%` }}
                />
              </span>
              <span className="storage-usage-value">{value}</span>
            </dd>
          </div>
        ))}
      </dl>
      <details className="storage-usage-help">
        <summary>About</summary>
        <p>Bars: largest reading = full width, not disk capacity. Mixed ages; not a total.</p>
        <p>
          Repos/worktrees: app-wide. Other rows: this workspace. Disposable: verified scratch.
          Evidence: all other scratch, including recovery data.
        </p>
        <p>
          Allocated blocks; hard links counted once; aliases skipped. APFS blocks may be shared—not
          exclusive or reclaimable.
        </p>
        <p>
          Partial: lower bound; may omit shared links. Retained: last known. Auto refresh: five
          minutes after completion.
        </p>
        {rows.some((row) => row.reasons.length) && (
          <ul>
            {rows
              .filter((row) => row.reasons.length)
              .map(({ label, reasons }) => (
                <li key={label}>
                  {label}: {reasons.join(", ")}
                </li>
              ))}
          </ul>
        )}
      </details>
    </section>
  );
}
