import type { PiToolExecution } from "../../../shared/piActivity";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import {
  MODEL_WAIT_LABEL,
  type PiSessionStatusSnapshot,
  type PiSessionElapsed,
} from "../../../shared/piSessionStatus";
import { SessionIndicatorSet } from "../../session-interaction/ui/SessionIndicatorSet";
import { ResponseMeasurementIndicators } from "../../session-interaction/ui/ResponseMeasurementIndicators";

function statusLabel(status: PiSessionStatusSnapshot["status"]): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function CockpitGeneralSessionStatusRow({
  snapshot,
  elapsed,
  measurement,
  execution,
}: {
  snapshot: PiSessionStatusSnapshot;
  elapsed: PiSessionElapsed | null;
  measurement?: PiResponseObservation | null;
  execution?: PiToolExecution | null;
}) {
  return (
    <section className="cockpit-general-session-status-row" aria-label="Live AI session status">
      <div className="cockpit-general-session-status-primary">
        <span className="pi-status-label">
          <span className={`pi-status-dot ${snapshot.status}`} aria-hidden="true" />
          <span className="cockpit-general-session-status-text">
            {snapshot.waitingForModel ? MODEL_WAIT_LABEL : statusLabel(snapshot.status)}
          </span>
        </span>
        {measurement || execution ? (
          <ResponseMeasurementIndicators observation={measurement} execution={execution} />
        ) : null}
      </div>

      <div className="cockpit-general-session-status-metrics" aria-label="Live AI session metrics">
        <SessionIndicatorSet
          currentModel={snapshot.currentModel}
          currentThinkingLevel={snapshot.currentThinkingLevel}
          contextPct={snapshot.contextPct}
          contextWindow={snapshot.contextWindow}
          turnCount={snapshot.turnCount}
          sessionCost={snapshot.sessionCost}
          elapsed={elapsed}
          variant="general-row"
        />
      </div>
    </section>
  );
}
