import { useAppSelector } from "../../../store/hooks";
import { selectNetworkAvailabilityIndicator } from "../state/networkAvailabilitySelectors";
import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";

const NETWORK_STATUS_CLASS = {
  offline: "network-availability-indicator--offline",
  checking: "network-availability-indicator--checking",
} as const;

export function NetworkAvailabilityIndicator() {
  const view = useAppSelector(selectNetworkAvailabilityIndicator);
  if (!view.visible) return null;

  const statusClass =
    view.status === "checking" ? NETWORK_STATUS_CLASS.checking : NETWORK_STATUS_CLASS.offline;

  return (
    <CopyableStatusTooltip hint="Network availability and recovery status." tooltip={view.tooltip}>
      <span
        className={`network-availability-indicator ${statusClass}`}
        role="status"
        aria-label={view.ariaLabel}
      >
        <span className="network-availability-indicator-dot" aria-hidden="true" />
        <span>{view.label}</span>
      </span>
    </CopyableStatusTooltip>
  );
}
