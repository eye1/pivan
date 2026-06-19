export function PiHarnessStatusBar({
  status,
  isCompacting,
  compactionLabel,
  currentModel,
  currentThinkingLevel,
  contextPct,
  turnCount,
  sessionCost,
  onOpenModelPicker,
  onOpenSettings,
}: {
  status: string;
  isCompacting: boolean;
  compactionLabel: string | null;
  currentModel: string | null;
  currentThinkingLevel: string | null;
  contextPct: number;
  turnCount: number;
  sessionCost: number;
  onOpenModelPicker: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="pi-status-bar">
      <span className={`pi-status-dot ${isCompacting ? "running" : status}`} />
      <span className="pi-status-text">
        {isCompacting ? (compactionLabel ?? "Auto-compacting...") : status}
      </span>
      <span className="pi-status-spacer" />
      {currentModel && (
        <span
          className="pi-current-model"
          title="Click to change model"
          onClick={onOpenModelPicker}
        >
          {currentModel}
        </span>
      )}
      {currentThinkingLevel && (
        <button
          type="button"
          className="pi-thinking-level"
          title="Open Pi settings"
          onClick={onOpenSettings}
        >
          Think: {currentThinkingLevel}
        </button>
      )}
      <span className="pi-context-bar">
        <span className="pi-context-fill" style={{ width: `${Math.min(contextPct, 100)}%` }} />
      </span>
      <span className="pi-status-info">{Math.round(contextPct)}%</span>
      {turnCount > 0 && (
        <span className="pi-token-stat" title={`Turns: ${turnCount}`}>
          ⟳{turnCount}
        </span>
      )}
      <span className="pi-status-info">${sessionCost.toFixed(2)}</span>
    </div>
  );
}
