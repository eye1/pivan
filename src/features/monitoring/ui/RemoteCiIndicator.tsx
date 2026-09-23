import { describeRemoteCiIndicator } from "../domain/remoteCiIndicator";
import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";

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
  if (!view.visible) return null;

  return (
    <CopyableStatusTooltip tooltip={view.tooltip}>
      <span
        className={`workspace-ci-indicator workspace-ci-indicator--remote ${TONE_CLASS[view.tone]}`}
        role="status"
        aria-label={view.ariaLabel}
      >
        <span>{view.label}</span>
      </span>
    </CopyableStatusTooltip>
  );
}
