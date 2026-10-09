import {
  clampContextPct,
  formatContextWindow,
  type PiSessionElapsed,
} from "../../../shared/piSessionStatus";

/**
 * The shared session indicator set (model, thinking level, context %, turns,
 * cost, elapsed) rendered by both the Pi session view bottom status bar and
 * the Cockpit General tab status row. The two surfaces render the identical
 * indicator set by construction; only the surface chrome (status dot/text,
 * spacer, wrapper metrics block, click wiring) stays surface-local.
 *
 * `variant` selects the surface-specific class/tooltip styling:
 * - "status-bar" — General-like pills inside the compact `PiHarnessStatusBar` shell.
 * - "general-row" — `cockpit-general-session-status-*` pills inside
 *   `CockpitGeneralSessionStatusRow`.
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
  /** Wrapper around the context bar + % value; null renders them inline. */
  contextWrapper: string | null;
  contextValue: string;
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
    contextValue: "cockpit-general-session-status-value",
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
    contextValue: "cockpit-general-session-status-value",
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
  contextPct: number;
  contextWindow?: number | null;
  turnCount: number;
  sessionCost: number;
  elapsed: PiSessionElapsed | null;
  variant: SessionIndicatorSetVariant;
  onOpenModelPicker?: () => void;
  onOpenThinkingPicker?: () => void;
}) {
  const style = VARIANT_STYLES[variant];
  const clampedContextPct = clampContextPct(contextPct);

  const capacityLabel = formatContextWindow(contextWindow);
  const contextBar = (
    <span className="pi-context-bar" aria-hidden={capacityLabel ? undefined : true}>
      <span
        className="pi-context-fill"
        aria-hidden="true"
        style={{ width: `${clampedContextPct}%` }}
      />
      {capacityLabel ? (
        <span
          className="pi-context-capacity"
          aria-label={`Model context capacity: ${capacityLabel} tokens`}
        >
          {capacityLabel}
        </span>
      ) : null}
    </span>
  );
  const contextValue = <span className={style.contextValue}>{Math.round(clampedContextPct)}%</span>;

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
        <span className={style.contextWrapper}>
          {contextBar}
          {contextValue}
        </span>
      ) : (
        <>
          {contextBar}
          {contextValue}
        </>
      )}
      {turnCount > 0 && (
        <span className={style.turns} title={`Turns: ${turnCount}`}>
          ⟳{turnCount}
        </span>
      )}
      <span className={style.cost} title={style.costTitle ?? undefined}>
        ${sessionCost.toFixed(2)}
      </span>
      {elapsed ? (
        <span className={style.elapsed} title="Elapsed session activity time">
          Elapsed {elapsed.label}
        </span>
      ) : null}
    </>
  );
}
