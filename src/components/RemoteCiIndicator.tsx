import type { RemoteCiMonitorSnapshot } from "../types";

const TONE_CLASS = {
  success: "workspace-ci-indicator--success",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  warning: "workspace-ci-indicator--warning",
  unknown: "workspace-ci-indicator--unknown",
} as const;

function toneFor(snapshot: RemoteCiMonitorSnapshot | null) {
  if (!snapshot) return "unknown" as const;
  if (snapshot.failed > 0) return "danger" as const;
  if (snapshot.unavailable > 0) return "warning" as const;
  if (snapshot.active > 0) return "pending" as const;
  return "success" as const;
}

function labelFor(snapshot: RemoteCiMonitorSnapshot | null) {
  if (!snapshot) return "Remote CI ?";
  if (snapshot.failed > 0) return `Remote CI ! ${snapshot.failed}`;
  if (snapshot.unavailable > 0) return `Remote CI — ${snapshot.unavailable}`;
  if (snapshot.active > 0) return `Remote CI … ${snapshot.active}`;
  return "Remote CI ✓";
}

export function RemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
}) {
  const tone = toneFor(snapshot);
  const label = inFlight && !snapshot ? "Remote CI …" : labelFor(snapshot);
  const summary = snapshot?.summary ?? "Remote CI hygiene has not checked this workspace yet.";
  const tooltip = [
    summary,
    snapshot ? `Changed task files: ${snapshot.changedTasks}` : null,
    snapshot ? `Checked: ${snapshot.checkedAt}` : null,
    lastError ? `Error: ${lastError}` : snapshot?.error ? `Error: ${snapshot.error}` : null,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");

  return (
    <span
      className={`workspace-ci-indicator ${TONE_CLASS[tone]}`}
      title={tooltip}
      role="status"
      aria-label={`Remote CI hygiene. ${summary}`}
    >
      <span className="workspace-ci-indicator-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
