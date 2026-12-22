import {
  clampContextPct,
  formatContextWindow,
  type PiSessionElapsed,
} from "../../../shared/piSessionStatus";

export function SessionIndicatorSet({
  currentModel,
  currentThinkingLevel,
  contextPct,
  contextWindow,
  turnCount,
  sessionCost,
  elapsed,
  onOpenModelPicker,
  onOpenThinkingPicker,
}: {
  currentModel: string | null;
  currentThinkingLevel: string | null;
  contextPct: number | null;
  contextWindow?: number | null;
  turnCount: number;
  sessionCost: number | null;
  elapsed: PiSessionElapsed | null;
  onOpenModelPicker: () => void;
  onOpenThinkingPicker: () => void;
}) {
  const unknown = contextPct === null;
  const clampedContextPct = clampContextPct(contextPct ?? 0);
  const usageLabel = unknown
    ? "Context usage unknown after compaction; waiting for fresh usage."
    : `Context used: ${Math.round(clampedContextPct)}%`;
  const capacityLabel = formatContextWindow(contextWindow);

  return (
    <>
      {currentModel ? (
        <button
          type="button"
          className="cockpit-general-session-status-pill mono pi-status-indicator-interactive"
          title="Click to change model"
          onClick={onOpenModelPicker}
        >
          {currentModel}
        </button>
      ) : null}
      {currentThinkingLevel ? (
        <button
          type="button"
          className="cockpit-general-session-status-pill pi-status-indicator-interactive"
          title="Change thinking for this session"
          onClick={onOpenThinkingPicker}
        >
          Think: {currentThinkingLevel}
        </button>
      ) : null}
      <span className="cockpit-general-session-context pi-status-indicator-context">
        <span
          className="pi-context-bar"
          title={usageLabel}
          role="progressbar"
          aria-label="Context used"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={unknown ? undefined : clampedContextPct}
          aria-valuetext={`${unknown ? usageLabel : `${Math.round(clampedContextPct)}% used`}${capacityLabel ? `; model context capacity: ${capacityLabel} tokens` : ""}`}
        >
          {!unknown && (
            <span
              className="pi-context-fill"
              aria-hidden="true"
              style={{ width: `${clampedContextPct}%` }}
            />
          )}
          {capacityLabel || unknown ? (
            <span
              className="pi-context-capacity"
              aria-label={
                capacityLabel ? `Model context capacity: ${capacityLabel} tokens` : undefined
              }
            >
              {unknown ? "?" : null}
              {unknown && capacityLabel ? " · " : null}
              {capacityLabel}
            </span>
          ) : null}
        </span>
      </span>
      {turnCount > 0 && (
        <span className="cockpit-general-session-status-value" title={`LLM turns: ${turnCount}`}>
          ⟳{turnCount}
        </span>
      )}
      <span className="cockpit-general-session-status-value" title="Session cost">
        {sessionCost === null ? "—" : `$${sessionCost.toFixed(2)}`}
      </span>
      {elapsed ? (
        <span
          className="cockpit-general-session-status-value"
          title="Complete applicable session activity span, from first to last credible activity; not measured work."
        >
          Elapsed {elapsed.label}
        </span>
      ) : null}
    </>
  );
}
