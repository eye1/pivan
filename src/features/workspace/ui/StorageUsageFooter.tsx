import { ManualPiSessionDialog } from "../../../components/ManualPiSessionDialog";
import { useAppSelector } from "../../../store/hooks";
import { selectRepairCleanupDefaults } from "../../../store/selectors/uiPrefsSelectors";
import {
  readStorageCategory,
  STORAGE_CATEGORY_LABELS,
  SYSTEM_TEMP_LABEL,
} from "../domain/storageUsageCompatibility";
import { STORAGE_CLEANUP_TITLE, useStorageCleanupAction } from "../hooks/useStorageCleanupAction";

const CLEANUP_LABEL = "Find storage to clean up";
const SYSTEM_TEMP_SCOPE =
  "Pivan items and the Node compile cache in the system temp folder that scheduled cleanup covers. Other temp files are not counted.";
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
  "directory-identities-full": "Workspace directory limit reached",
  "shared-identities-full": "Workspace shared-file limit reached",
  "shared-memberships-full": "Workspace shared-file entry limit reached",
  "cache-verification-pending": "Historical cache; identity verification pending",
  "shared-links-uncertain": "Mixed-time shared allocation uncertainty",
  "unsafe-descendant": "Replaced descendant; safe siblings retained",
  "device-changed": "Device changed",
  "io-error": "Filesystem I/O error",
  "overlapping-root": "Overlapping roots rejected",
  "measurement-clock-changed": "Measurement clock changed; age uncertain",
};

function formatAllocated(bytes: number): string {
  const units = ["B", "kB", "MB", "GB", "TB", "PB"];
  let index = 0;
  let scale = 1;
  while (index < units.length - 1 && bytes >= scale * 1000) {
    index += 1;
    scale *= 1000;
  }
  return `${(bytes / scale).toLocaleString(undefined, { maximumFractionDigits: index ? 1 : 0 })} ${units[index]}`;
}

export function StorageUsageFooter() {
  const root = useAppSelector((state) => state.workspace.summary?.root);
  const facts = useAppSelector((state) => state.workspace.storageUsage);
  const defaults = useAppSelector(selectRepairCleanupDefaults);
  const cleanup = useStorageCleanupAction();
  const confirmation = cleanup.confirmation ? (
    <ManualPiSessionDialog
      key={cleanup.confirmation.id}
      defaults={defaults}
      title={STORAGE_CLEANUP_TITLE}
      description="The session finds cleanup candidates and waits. It removes only items you name later."
      onCancel={cleanup.confirmation.dismiss}
      onStart={cleanup.confirmation.start}
    />
  ) : null;
  if (!root) return confirmation;
  const snapshot = facts?.snapshot?.workspaceRoot === root ? facts.snapshot : null;
  const stale = Boolean(facts?.error || snapshot?.stale);
  const rows = STORAGE_CATEGORY_LABELS.map((label, index) => {
    const { row, bytes } = readStorageCategory(snapshot, index);
    const partial = row?.status === "partial";
    const retained = Boolean(row?.retained);
    const old = stale || retained || Boolean(row?.stale);
    const quality =
      bytes === null ? "" : retained ? "Retained" : old ? "Stale" : partial ? "Partial" : "";
    const scope = label === SYSTEM_TEMP_LABEL ? SYSTEM_TEMP_SCOPE : undefined;
    const reasons = (row?.reasons ?? []).map((reason) =>
      scope && reason === "root-missing"
        ? "Temp folder missing"
        : (REASONS[reason] ?? "Incomplete"),
    );
    const value = bytes === null ? "Not measured" : formatAllocated(bytes);
    if (!scope && (snapshot?.refresh?.cacheWriteError || snapshot?.refresh?.cacheError))
      reasons.push("Cache write failed; current measurements are memory-only");
    return { label, index, bytes, partial, retained, old, quality, reasons, value, scope };
  }).sort((a, b) => {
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
        <span className="storage-usage-status">
          {status === "Partial" || status === "Stale" ? "" : status}
        </span>
        <button
          type="button"
          className="editor-action-btn"
          aria-label={CLEANUP_LABEL}
          title={cleanup.disabledReason ?? CLEANUP_LABEL}
          aria-description={cleanup.disabledReason ?? undefined}
          disabled={Boolean(cleanup.disabledReason)}
          onClick={cleanup.request}
        >
          <span aria-hidden="true">🔧</span>
        </button>
      </div>
      {confirmation}
      <dl>
        {rows.map(({ label, bytes, partial, old, quality, reasons, value, scope }) => (
          <div className="storage-usage-row" key={label} title={scope}>
            <dt>
              <span>{label}</span>
            </dt>
            <dd
              aria-label={[`${label}: ${value}`, quality, ...reasons, scope]
                .filter(Boolean)
                .join(", ")}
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
              <span className="storage-usage-value">{value}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
