import type { PiSessionElapsed } from "../../../shared/piSessionStatus";
import { SessionIndicatorSet } from "./SessionIndicatorSet";

export function PiHarnessStatusBar({
  status,
  isCompacting,
  compactionLabel,
  currentModel,
  currentThinkingLevel,
  contextPct,
  turnCount,
  sessionCost,
  elapsed,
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
  elapsed: PiSessionElapsed | null;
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
      <SessionIndicatorSet
        currentModel={currentModel}
        currentThinkingLevel={currentThinkingLevel}
        contextPct={contextPct}
        turnCount={turnCount}
        sessionCost={sessionCost}
        elapsed={elapsed}
        variant="status-bar"
        onOpenModelPicker={onOpenModelPicker}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
}
