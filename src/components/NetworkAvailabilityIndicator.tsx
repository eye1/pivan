import { useAppSelector } from "../store/hooks";
import { selectNetworkAvailabilityIndicator } from "../store/selectors/networkAvailabilitySelectors";
import { CopyableStatusTooltip } from "./CopyableStatusTooltip";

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
    <CopyableStatusTooltip tooltip={view.tooltip}>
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
