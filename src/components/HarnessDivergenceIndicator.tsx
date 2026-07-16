import { useAppSelector } from "../store/hooks";
import { selectHarnessDivergenceIndicator } from "../store/selectors/gitSelectors";

const DIVERGENCE_STATUS_CLASS = {
  ahead: "harness-divergence-indicator--ahead",
  behind: "harness-divergence-indicator--behind",
  split: "harness-divergence-indicator--split",
  "diagnostic-info": "harness-divergence-indicator--diagnostic-info",
  "diagnostic-warning": "harness-divergence-indicator--diagnostic-warning",
  "diagnostic-error": "harness-divergence-indicator--diagnostic-error",
} as const;

export function HarnessDivergenceIndicator({
  onRequestRepairSession,
}: {
  onRequestRepairSession?: () => void;
}) {
  const view = useAppSelector(selectHarnessDivergenceIndicator);
  if (!view.visible) return null;

  const className = `harness-divergence-indicator ${DIVERGENCE_STATUS_CLASS[view.status]}`;
  const title = onRequestRepairSession
    ? `${view.tooltip} Click to start a guided harness sync repair Pi session.`
    : view.tooltip;
  const ariaLabel = onRequestRepairSession
    ? `${view.ariaLabel} Start guided harness sync repair Pi session.`
    : view.ariaLabel;
  const content = (
    <>
      <span className="harness-divergence-indicator-dot" aria-hidden="true" />
      <span>{view.label}</span>
    </>
  );

  if (onRequestRepairSession) {
    return (
      <button
        type="button"
        className={className}
        title={title}
        aria-label={ariaLabel}
        onClick={onRequestRepairSession}
      >
        {content}
      </button>
    );
  }

  return (
    <span className={className} role="status" title={title} aria-label={ariaLabel}>
      {content}
    </span>
  );
}
