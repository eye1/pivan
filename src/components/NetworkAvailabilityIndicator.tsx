import { useAppSelector } from "../store/hooks";
import { selectNetworkAvailabilityIndicator } from "../store/selectors/networkAvailabilitySelectors";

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
    <span
      className={`network-availability-indicator ${statusClass}`}
      role="status"
      title={view.tooltip}
      aria-label={view.ariaLabel}
    >
      <span className="network-availability-indicator-dot" aria-hidden="true" />
      <span>{view.label}</span>
    </span>
  );
}
