import type { PiSessionStatusSnapshot, PiSessionElapsed } from "../lib/piSessionStatus";
import { SessionIndicatorSet } from "./SessionIndicatorSet";

function statusLabel(status: PiSessionStatusSnapshot["status"]): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function CockpitGeneralSessionStatusRow({
  snapshot,
  elapsed,
  onAnalyzeOptimizations,
  analyzeOptimizationsDisabled,
  analyzeOptimizationsDisabledReason,
}: {
  snapshot: PiSessionStatusSnapshot;
  elapsed: PiSessionElapsed | null;
  onAnalyzeOptimizations?: () => void;
  analyzeOptimizationsDisabled?: boolean;
  analyzeOptimizationsDisabledReason?: string | null;
}) {
  return (
    <section className="cockpit-general-session-status-row" aria-label="Live Pi session status">
      <div className="cockpit-general-session-status-primary">
        <span className={`pi-status-dot ${snapshot.status}`} aria-hidden="true" />
        <span className="cockpit-general-session-status-text">{statusLabel(snapshot.status)}</span>
      </div>

      <div className="cockpit-general-session-status-metrics" aria-label="Live Pi session metrics">
        <SessionIndicatorSet
          currentModel={snapshot.currentModel}
          currentThinkingLevel={snapshot.currentThinkingLevel}
          contextPct={snapshot.contextPct}
          turnCount={snapshot.turnCount}
          sessionCost={snapshot.sessionCost}
          elapsed={elapsed}
          variant="general-row"
        />
      </div>

      {onAnalyzeOptimizations ? (
        <div className="cockpit-general-session-status-actions">
          <button
            type="button"
            className="secondary-button compact-button cockpit-general-optimization-button"
            onClick={onAnalyzeOptimizations}
            disabled={Boolean(analyzeOptimizationsDisabled)}
            title={
              analyzeOptimizationsDisabledReason ??
              "Open a dedicated Pi session to analyze bounded Cockpit General evidence."
            }
            aria-label="Analyze Cockpit General optimization opportunities"
          >
            Analyze optimizations
          </button>
        </div>
      ) : null}
    </section>
  );
}
