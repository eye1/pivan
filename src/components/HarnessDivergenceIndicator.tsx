import { useAppSelector } from "../store/hooks";
import { selectHarnessDivergenceIndicator } from "../store/selectors/gitSelectors";

const DIVERGENCE_STATUS_CLASS = {
  ahead: "harness-divergence-indicator--ahead",
  behind: "harness-divergence-indicator--behind",
  split: "harness-divergence-indicator--split",
} as const;

export function HarnessDivergenceIndicator() {
  const view = useAppSelector(selectHarnessDivergenceIndicator);
  if (!view.visible) return null;

  return (
    <span
      className={`harness-divergence-indicator ${DIVERGENCE_STATUS_CLASS[view.status]}`}
      role="status"
      title={view.tooltip}
      aria-label={view.ariaLabel}
    >
      <span className="harness-divergence-indicator-dot" aria-hidden="true" />
      <span>{view.label}</span>
    </span>
  );
}
