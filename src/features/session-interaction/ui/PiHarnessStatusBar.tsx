import type { ComponentProps, Ref } from "react";
import { useTimingPresentation } from "../hooks/useTimingPresentation";
import {
  CONNECTION_RECOVERY_LABELS,
  MODEL_WAIT_LABEL,
  type PiConnectionRecoveryPhase,
  type PiSessionElapsed,
} from "../../../shared/piSessionStatus";
import type { PiToolExecution } from "../../../shared/piActivity";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import { SessionIndicatorSet } from "./SessionIndicatorSet";
import { ResponseMeasurementIndicators } from "./ResponseMeasurementIndicators";

export function PiHarnessSessionStatusBar({
  sessionId,
  ...props
}: Omit<ComponentProps<typeof PiHarnessStatusBar>, "elapsed" | "elementRef"> & {
  sessionId: string;
}) {
  const { element, sample } = useTimingPresentation<HTMLDivElement>(sessionId);
  return <PiHarnessStatusBar {...props} elementRef={element} elapsed={sample.elapsed} />;
}

export function PiHarnessStatusBar({
  elementRef,
  status,
  waitingForModel = false,
  connectionRecovery,
  isCompacting,
  compactionLabel,
  currentModel,
  currentThinkingLevel,
  contextPct,
  contextWindow,
  turnCount,
  sessionCost,
  elapsed,
  measurement,
  execution,
  onOpenModelPicker,
  onOpenThinkingPicker,
}: {
  elementRef?: Ref<HTMLDivElement>;
  status: string;
  waitingForModel?: boolean;
  connectionRecovery?: PiConnectionRecoveryPhase;
  isCompacting: boolean;
  compactionLabel: string | null;
  currentModel: string | null;
  currentThinkingLevel: string | null;
  contextPct: number | null;
  contextWindow?: number | null;
  turnCount: number;
  sessionCost: number | null;
  elapsed: PiSessionElapsed | null;
  measurement?: PiResponseObservation | null;
  execution?: PiToolExecution | null;
  onOpenModelPicker: () => void;
  onOpenThinkingPicker: () => void;
}) {
  const dot =
    isCompacting || connectionRecovery === "resuming"
      ? "running"
      : connectionRecovery === "waiting"
        ? "disconnected"
        : status;
  return (
    <div className="pi-status-bar" ref={elementRef}>
      <div className="pi-status-primary">
        <span className="pi-status-label">
          <span className={`pi-status-dot ${dot}`} aria-hidden="true" />
          <span
            className="pi-status-text"
            style={{ textTransform: waitingForModel || connectionRecovery ? "none" : undefined }}
          >
            {isCompacting
              ? (compactionLabel ?? "Auto-compacting...")
              : connectionRecovery
                ? CONNECTION_RECOVERY_LABELS[connectionRecovery]
                : waitingForModel
                  ? MODEL_WAIT_LABEL
                  : status}
          </span>
        </span>
        {measurement || execution ? (
          <ResponseMeasurementIndicators observation={measurement} execution={execution} />
        ) : null}
      </div>
      <div className="pi-status-metrics">
        <SessionIndicatorSet
          currentModel={currentModel}
          currentThinkingLevel={currentThinkingLevel}
          contextPct={contextPct}
          contextWindow={contextWindow}
          turnCount={turnCount}
          sessionCost={sessionCost}
          elapsed={elapsed}
          onOpenModelPicker={onOpenModelPicker}
          onOpenThinkingPicker={onOpenThinkingPicker}
        />
      </div>
    </div>
  );
}
