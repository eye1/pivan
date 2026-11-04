import { useState } from "react";
import { useAppSelector } from "../../../store/hooks";
import type { StorageUsageSnapshot } from "../../../services/storageUsage";

const ROWS = [
  "Main repos",
  "Worktrees",
  "Task files",
  "Artifacts",
  "Disposable scratches",
  "Other scratches",
] as const;
const CATEGORY_HELP = [
  "Allocated space in admitted configured main repository checkouts, app-wide (not just this workspace). Includes hidden, ignored, dependency and build data.",
  "Allocated space in admitted configured worktree checkouts, app-wide (not just this workspace).",
  "Allocated space in the selected workspace’s epics folder, including task packets and their content.",
  "Allocated space in the selected workspace’s artifacts folder.",
  "Allocated space in physical tmp/Edddd/Tdddd/disposable folders in the selected workspace. Physical membership is not deletion eligibility or a promise that space can be reclaimed.",
  "Allocated space in the rest of the selected workspace’s tmp folder, including evidence, default, legacy and unclassified scratches.",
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
  "verification-pending": "Verifying coverage",
  "coverage-pending": "Estimated coverage in progress",
  "filesystem-changed": "Coverage changed; reading incomplete",
  "proof-changed": "Scratch proof changed",
  "resource-bound": "Resource limit",
  "cache-verification-pending": "Historical cache; identity verification pending",
  "shared-links-uncertain": "Mixed-time shared allocation uncertainty",
  "unsafe-descendant": "Replaced descendant; safe siblings retained",
  "device-changed": "Device changed",
  "io-error": "Filesystem I/O error",
  "overlapping-root": "Overlapping roots rejected",
  "measurement-clock-changed": "Measurement clock changed; age uncertain",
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

function calculationAge(observed: number | null | undefined, now: number): string | undefined {
  if (
    typeof observed !== "number" ||
    !Number.isFinite(observed) ||
    observed < 0 ||
    observed > 8.64e15
  ) {
    return undefined;
  }
  const minutes = Math.floor(Math.max(0, now - observed) / 60_000);
  if (minutes < 1) return "Calculated just now";
  const [amount, unit] =
    minutes < 60
      ? [minutes, "minute"]
      : minutes < 1440
        ? [Math.floor(minutes / 60), "hour"]
        : [Math.floor(minutes / 1440), "day"];
  return `Calculated ${amount} ${unit}${amount === 1 ? "" : "s"} ago`;
}

function categoryHelp(
  index: number,
  row: StorageUsageSnapshot["categories"][number] | undefined,
  age: string | undefined,
  quality: string,
  reasons: string[],
) {
  const provenance = row?.provenance?.version === 1 ? row.provenance : undefined;
  const reuse = provenance?.reusedRoots
    ? `${provenance.reusedRoots} root estimates reused without remeasurement or unchanged-content verification.`
    : "";
  const refresh = provenance
    ? row?.stale || row?.retained || provenance.unknownRoots || provenance.historicalRoots
      ? "Refresh or admission pending; older available readings may be retained."
      : "Within the owner’s refresh policy; age alone does not mean stale."
    : "Legacy timing/refresh detail may be unavailable.";
  return [
    CATEGORY_HELP[index],
    "Best-effort allocated-block estimate; mixed measurement times, not an atomic total or reclaimable space.",
    age ?? "Measurement age unavailable.",
    provenance?.historicalRoots ? "Historical cache awaits current identity admission." : "",
    provenance && provenance.oldestAt !== provenance.newestAt ? "Mixed-age root estimates." : "",
    reuse,
    refresh,
    quality,
    ...reasons,
  ]
    .filter(Boolean)
    .join(" ");
}

export function StorageUsageFooter() {
  const [now, setNow] = useState(Date.now);
  const root = useAppSelector((state) => state.workspace.summary?.root);
  const facts = useAppSelector((state) => state.workspace.storageUsage);
  if (!root) return null;
  const snapshot = facts?.snapshot?.workspaceRoot === root ? facts.snapshot : null;
  const stale = Boolean(facts?.error || snapshot?.stale);
  const rows = ROWS.map((label, index) => {
    // Legacy proof-based samples have incompatible partition semantics. Keep
    // non-scratch facts, but wait for physical samples instead of relabeling them.
    const row =
      index < 4 || snapshot?.scratchDefinition === "physical-v1"
        ? snapshot?.categories[index]
        : undefined;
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
    const calculated = bytes === null ? undefined : calculationAge(observed, now);
    const provenance = row?.provenance?.version === 1 ? row.provenance : undefined;
    const age = provenance?.clockUncertain
      ? "Measurement clock changed; age uncertain"
      : provenance && typeof observed === "number" && observed > now
        ? "Measurement clock is ahead; refresh due"
        : calculated && provenance
          ? `Oldest sample: ${calculated.toLowerCase()}${provenance.oldestAt !== provenance.newestAt ? "; mixed-age root estimates" : ""}${provenance.historicalRoots ? "; historical cache awaiting verification" : ""}`
          : calculated;
    if (snapshot?.refresh?.cacheWriteError || snapshot?.refresh?.cacheError)
      reasons.push("Cache write failed; current measurements are memory-only");
    const help = categoryHelp(index, row, age, quality, reasons);
    return { label, index, bytes, partial, retained, old, quality, reasons, value, age, help };
  }).sort((a, b) => {
    // Order only display rows: native tuple positions remain category identities.
    if (a.bytes === null) return b.bytes === null ? a.index - b.index : 1;
    if (b.bytes === null) return -1;
    return b.bytes - a.bytes || a.index - b.index;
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
        <span>{status === "Partial" ? "" : status}</span>
      </div>
      <dl>
        {rows.map(({ label, bytes, partial, old, quality, reasons, value, age, help }) => (
          <div className="storage-usage-row" key={label}>
            <dt>
              <details className="storage-category-help">
                <summary title={help} onFocus={() => setNow(Date.now())}>
                  <span>{label}</span>
                </summary>
                <p>{help}</p>
              </details>
              {quality && quality !== "Retained" && quality !== "Partial" && (
                <small>{quality}</small>
              )}
            </dt>
            <dd
              aria-label={[`${label}: ${value}`, quality, ...reasons].filter(Boolean).join(", ")}
              aria-description={age}
            >
              <span
                className={`storage-usage-track${bytes === null ? " storage-usage-unknown" : ""}${old || partial ? " storage-usage-incomplete" : ""}`}
                aria-hidden="true"
              >
                <span
                  className="storage-usage-fill"
                  style={{ width: `${bytes !== null && scale > 0 ? (bytes / scale) * 100 : 0}%` }}
                />
              </span>
              <span
                className="storage-usage-value"
                title={age}
                onMouseEnter={() => setNow(Date.now())}
              >
                {value}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
