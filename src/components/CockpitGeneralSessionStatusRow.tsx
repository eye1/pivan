import type { PiSessionStatusSnapshot, PiSessionElapsed } from "../lib/piSessionStatus";

function clampContextPct(contextPct: number): number {
  if (!Number.isFinite(contextPct)) return 0;
  return Math.max(0, Math.min(contextPct, 100));
}

function statusLabel(status: PiSessionStatusSnapshot["status"]): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function CockpitGeneralSessionStatusRow({
  snapshot,
  elapsed,
}: {
  snapshot: PiSessionStatusSnapshot;
  elapsed: PiSessionElapsed | null;
}) {
  const contextPct = clampContextPct(snapshot.contextPct);

  return (
    <section className="cockpit-general-session-status-row" aria-label="Live Pi session status">
      <div className="cockpit-general-session-status-primary">
        <span className={`pi-status-dot ${snapshot.status}`} aria-hidden="true" />
        <span className="cockpit-general-session-status-text">{statusLabel(snapshot.status)}</span>
      </div>

      <div className="cockpit-general-session-status-metrics" aria-label="Live Pi session metrics">
        {snapshot.currentModel ? (
          <span className="cockpit-general-session-status-pill mono" title="Current model">
            {snapshot.currentModel}
          </span>
        ) : null}
        {snapshot.currentThinkingLevel ? (
          <span className="cockpit-general-session-status-pill" title="Current thinking level">
            Think: {snapshot.currentThinkingLevel}
          </span>
        ) : null}
        <span className="cockpit-general-session-context" title="Context usage">
          <span className="pi-context-bar" aria-hidden="true">
            <span className="pi-context-fill" style={{ width: `${contextPct}%` }} />
          </span>
          <span className="cockpit-general-session-status-value">{Math.round(contextPct)}%</span>
        </span>
        {snapshot.turnCount > 0 ? (
          <span
            className="cockpit-general-session-status-value"
            title={`Turns: ${snapshot.turnCount}`}
          >
            ⟳{snapshot.turnCount}
          </span>
        ) : null}
        <span className="cockpit-general-session-status-value" title="Session cost">
          ${snapshot.sessionCost.toFixed(2)}
        </span>
        {elapsed ? (
          <span
            className="cockpit-general-session-status-value"
            title="Elapsed session activity time"
          >
            Elapsed {elapsed.label}
          </span>
        ) : null}
      </div>
    </section>
  );
}
