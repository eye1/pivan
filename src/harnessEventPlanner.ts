import type { HarnessGuiEvent } from "./types";
import { resolveHarnessEventRoute, type HarnessEventRoute } from "./harnessEvents";

// ---------------------------------------------------------------------------
// Pure event planner — no side effects, no React state, fully testable.
//
// Takes a harness event + current live-session ID + a timestamp and returns a
// plan: which pre-route actions to apply (agent status changes) and which
// route to dispatch for side-effect execution.
// ---------------------------------------------------------------------------

export type PreRouteAction =
  | { kind: "agent-busy"; sessionId: number; note: string | null }
  | { kind: "agent-idle"; sessionId: number }
  | { kind: "agent-awaiting-input"; sessionId: number };

export type HarnessEventPlan = {
  /** Agent-status state mutations to apply before route dispatch. */
  preRouteActions: PreRouteAction[];
  /** Route to dispatch. "skip" if preRouteActions consumed the event or the event should be dropped. */
  route: HarnessEventRoute;
  /** Parsed numeric session ID from the event, or null. */
  eventSessionId: number | null;
};

export function planHarnessEvent(
  event: HarnessGuiEvent,
  liveTerminalSessionId: number | null,
): HarnessEventPlan {
  const eventSessionId = event.guiTerminalSessionId
    ? parseInt(event.guiTerminalSessionId, 10)
    : null;
  const hasEventSession = eventSessionId !== null && !isNaN(eventSessionId);
  const effectiveSessionId = hasEventSession ? eventSessionId : null;

  const preRouteActions: PreRouteAction[] = [];

  if (hasEventSession) {
    const sid = effectiveSessionId!;
    switch (event.eventType) {
      case "agent-busy":
        preRouteActions.push({ kind: "agent-busy", sessionId: sid, note: event.note });
        break;
      case "agent-idle":
        preRouteActions.push({ kind: "agent-idle", sessionId: sid });
        break;
      case "agent-awaiting-input":
        preRouteActions.push({ kind: "agent-awaiting-input", sessionId: sid });
        break;
    }
  }

  // Pre-route actions consume the event — no further route dispatch needed.
  const route =
    preRouteActions.length > 0
      ? "skip"
      : resolveHarnessEventRoute(event, effectiveSessionId, liveTerminalSessionId);

  return { preRouteActions, route, eventSessionId: effectiveSessionId };
}
