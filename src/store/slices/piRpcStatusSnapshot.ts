import {
  normalizeContextWindow,
  normalizeContextPct,
  normalizeSessionUsage,
  type PiSessionStatusSnapshot,
} from "../../shared/piSessionStatus";
import type { PiRpcSessionState } from "../../features/session-interaction/state/piRpcSlice";

/** Metadata refresh must not overwrite the run's lifecycle or failure outcome. */
export function applyPiRpcStatusSnapshot(
  session: PiRpcSessionState,
  snapshot: Partial<Omit<PiSessionStatusSnapshot, "status">>,
): void {
  if ("currentModel" in snapshot) {
    const nextModel = snapshot.currentModel ?? null;
    if (session.currentModel !== nextModel) {
      session.thinkingCapabilities = null;
      session.contextWindow = null;
    }
    session.currentModel = nextModel;
  }
  if ("contextWindow" in snapshot) {
    session.contextWindow = session.currentModel
      ? normalizeContextWindow(snapshot.contextWindow)
      : null;
  }
  if ("currentThinkingLevel" in snapshot) {
    session.currentThinkingLevel = snapshot.currentThinkingLevel ?? null;
  }
  const contextPct = normalizeContextPct(snapshot.contextPct);
  if (contextPct !== null) session.contextPct = contextPct;
  if ("turnCount" in snapshot) session.turnCount = snapshot.turnCount ?? 0;
  if ("sessionCost" in snapshot) session.sessionCost = snapshot.sessionCost ?? null;
  if ("sessionUsage" in snapshot)
    session.sessionUsage = normalizeSessionUsage(snapshot.sessionUsage);
}
