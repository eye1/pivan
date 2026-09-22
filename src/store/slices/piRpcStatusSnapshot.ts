import type { PiSessionStatusSnapshot } from "../../shared/piSessionStatus";
import type { PiRpcSessionState } from "../../features/session-interaction/state/piRpcSlice";

/** Metadata refresh must not overwrite the run's lifecycle or failure outcome. */
export function applyPiRpcStatusSnapshot(
  session: PiRpcSessionState,
  snapshot: Partial<Omit<PiSessionStatusSnapshot, "status">>,
): void {
  if ("currentModel" in snapshot) {
    const nextModel = snapshot.currentModel ?? null;
    if (session.currentModel !== nextModel) session.thinkingCapabilities = null;
    session.currentModel = nextModel;
  }
  if ("currentThinkingLevel" in snapshot) {
    session.currentThinkingLevel = snapshot.currentThinkingLevel ?? null;
  }
  if ("contextPct" in snapshot) session.contextPct = snapshot.contextPct ?? 0;
  if ("turnCount" in snapshot) session.turnCount = snapshot.turnCount ?? 0;
  if ("sessionCost" in snapshot) session.sessionCost = snapshot.sessionCost ?? 0;
}
