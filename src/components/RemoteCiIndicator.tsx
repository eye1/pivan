import { describeRemoteCiIndicator } from "../lib/remoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../types";

const TONE_CLASS = {
  success: "workspace-ci-indicator--success",
  pending: "workspace-ci-indicator--pending",
  danger: "workspace-ci-indicator--danger",
  warning: "workspace-ci-indicator--warning",
  unknown: "workspace-ci-indicator--unknown",
} as const;

export function RemoteCiIndicator({
  snapshot,
  inFlight,
  lastError,
}: {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastError: string | null;
}) {
  const view = describeRemoteCiIndicator({ snapshot, inFlight, lastError });

  return (
    <span
      className={`workspace-ci-indicator workspace-ci-indicator--remote ${TONE_CLASS[view.tone]}`}
      title={view.tooltip}
      role="status"
      aria-label={view.ariaLabel}
    >
      <span
        className="workspace-ci-indicator-dot workspace-ci-indicator-dot--remote"
        aria-hidden="true"
      />
      <span>{view.label}</span>
    </span>
  );
}
