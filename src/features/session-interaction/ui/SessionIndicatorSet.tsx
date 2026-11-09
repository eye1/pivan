import {
  clampContextPct,
  formatContextWindow,
  type PiSessionElapsed,
} from "../../../shared/piSessionStatus";

/**
 * The shared session indicator set (model, thinking level, context %, turns,
 * cost, elapsed) retained by the Pi session view bottom status bar. Indicators
 * now has a separate statistics projection; its removed wrapper no longer
 * mounts this component. Shared General-style classes and the read-only variant
 * remain compatible; surface chrome and click wiring stay surface-local.
 *
 * `variant` selects the surface-specific class/tooltip styling:
 * - "status-bar" — General-like pills inside the compact `PiHarnessStatusBar` shell.
 * - "general-row" — legacy read-only `cockpit-general-session-status-*` pills.
 *
 * Click behaviors are opt-in via `onOpenModelPicker` / `onOpenThinkingPicker` and
 * are only wired by surfaces that need them (the status bar). The General tab
 * row keeps plain, non-interactive indicators.
 */
export type SessionIndicatorSetVariant = "status-bar" | "general-row";

interface SessionIndicatorVariantStyle {
  model: string;
  modelTitle: string;
  thinking: string;
  thinkingTitle: string;
  /** Wrapper around the context bar; null renders it inline. */
  contextWrapper: string | null;
  turns: string;
  cost: string;
  costTitle: string | null;
  elapsed: string;
}

const VARIANT_STYLES: Record<SessionIndicatorSetVariant, SessionIndicatorVariantStyle> = {
  "status-bar": {
    model: "cockpit-general-session-status-pill mono pi-status-indicator-interactive",
    modelTitle: "Click to change model",
    thinking: "cockpit-general-session-status-pill pi-status-indicator-interactive",
    thinkingTitle: "Change thinking for this session",
    contextWrapper: "cockpit-general-session-context pi-status-indicator-context",
    turns: "cockpit-general-session-status-value",
    cost: "cockpit-general-session-status-value",
    costTitle: "Session cost",
    elapsed: "cockpit-general-session-status-value",
  },
  "general-row": {
    model: "cockpit-general-session-status-pill mono",
    modelTitle: "Current model",
    thinking: "cockpit-general-session-status-pill",
    thinkingTitle: "Current thinking level",
    contextWrapper: "cockpit-general-session-context",
    turns: "cockpit-general-session-status-value",
    cost: "cockpit-general-session-status-value",
    costTitle: "Session cost",
    elapsed: "cockpit-general-session-status-value",
  },
};

export function SessionIndicatorSet({
  currentModel,
  currentThinkingLevel,
  contextPct,
  contextWindow,
  turnCount,
  sessionCost,
  elapsed,
  variant,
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
  variant: SessionIndicatorSetVariant;
  onOpenModelPicker?: () => void;
  onOpenThinkingPicker?: () => void;
}) {
  const style = VARIANT_STYLES[variant];
  const unknown = contextPct === null;
  const clampedContextPct = clampContextPct(contextPct ?? 0);
  const usageLabel = unknown
    ? "Context usage unknown after compaction; waiting for fresh usage."
    : `Context used: ${Math.round(clampedContextPct)}%`;

  const capacityLabel = formatContextWindow(contextWindow);
  const contextBar = (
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
          aria-label={capacityLabel ? `Model context capacity: ${capacityLabel} tokens` : undefined}
        >
          {unknown ? "?" : null}
          {unknown && capacityLabel ? " · " : null}
          {capacityLabel}
        </span>
      ) : null}
    </span>
  );

  return (
    <>
      {currentModel ? (
        onOpenModelPicker ? (
          <button
            type="button"
            className={style.model}
            title={style.modelTitle}
            onClick={onOpenModelPicker}
          >
            {currentModel}
          </button>
        ) : (
          <span className={style.model} title={style.modelTitle}>
            {currentModel}
          </span>
        )
      ) : null}
      {currentThinkingLevel ? (
        onOpenThinkingPicker ? (
          <button
            type="button"
            className={style.thinking}
            title={style.thinkingTitle}
            onClick={onOpenThinkingPicker}
          >
            Think: {currentThinkingLevel}
          </button>
        ) : (
          <span className={style.thinking} title={style.thinkingTitle}>
            Think: {currentThinkingLevel}
          </span>
        )
      ) : null}
      {style.contextWrapper ? (
        <span className={style.contextWrapper}>{contextBar}</span>
      ) : (
        contextBar
      )}
      {turnCount > 0 && (
        <span className={style.turns} title={`Turns: ${turnCount}`}>
          ⟳{turnCount}
        </span>
      )}
      <span className={style.cost} title={style.costTitle ?? undefined}>
        {sessionCost === null ? "—" : `$${sessionCost.toFixed(2)}`}
      </span>
      {elapsed ? (
        <span
          className={style.elapsed}
          title="Complete applicable session activity span, from first to last credible activity; not measured work."
        >
          Elapsed {elapsed.label}
        </span>
      ) : null}
    </>
  );
}
