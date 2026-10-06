import { MODEL_WAIT_LABEL, type PiSessionElapsed } from "../../../shared/piSessionStatus";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import { SessionIndicatorSet } from "./SessionIndicatorSet";

export function PiHarnessStatusBar({
  status,
  waitingForModel = false,
  isCompacting,
  compactionLabel,
  currentModel,
  currentThinkingLevel,
  contextPct,
  turnCount,
  sessionCost,
  elapsed,
  measurement,
  onOpenModelPicker,
  onOpenSettings,
}: {
  status: string;
  waitingForModel?: boolean;
  isCompacting: boolean;
  compactionLabel: string | null;
  currentModel: string | null;
  currentThinkingLevel: string | null;
  contextPct: number;
  turnCount: number;
  sessionCost: number;
  elapsed: PiSessionElapsed | null;
  measurement?: PiResponseObservation | null;
  onOpenModelPicker: () => void;
  onOpenSettings: () => void;
}) {
  return (
    <div className="pi-status-bar">
      <span className={`pi-status-dot ${isCompacting ? "running" : status}`} aria-hidden="true" />
      <span
        className="pi-status-text"
        style={{ textTransform: waitingForModel ? "none" : undefined }}
      >
        {isCompacting
          ? (compactionLabel ?? "Auto-compacting...")
          : waitingForModel
            ? MODEL_WAIT_LABEL
            : status}
      </span>
      <span className="pi-status-spacer" />
      <SessionIndicatorSet
        currentModel={currentModel}
        currentThinkingLevel={currentThinkingLevel}
        contextPct={contextPct}
        turnCount={turnCount}
        sessionCost={sessionCost}
        elapsed={elapsed}
        measurement={measurement}
        variant="status-bar"
        onOpenModelPicker={onOpenModelPicker}
        onOpenSettings={onOpenSettings}
      />
    </div>
  );
}
