import { parseKanbanPiSessionLink } from "../../lib/kanbanScheduler";
import type { RootState } from "../store";
import { selectActivePiRpcCockpitSessionIds } from "./harnessSelectors";
import { selectPiStatuses } from "./piRpcSelectors";

/** Recorded identity plus current registration, never selection, locks or session history. */
export function selectKanbanDispatcherStatus(
  state: RootState,
  piSession: string | null | undefined,
): string | null {
  // Reject malformed partial cockpit links instead of treating them as RPC-only identity.
  if (!piSession || !/^\S+(?:\s+cockpit:\d+)?$/.test(piSession.trim())) return null;
  const { rpcSessionId, cockpitSessionId } = parseKanbanPiSessionLink(piSession);
  if (!rpcSessionId) return null;
  const activeIds = selectActivePiRpcCockpitSessionIds(state);
  const mapping = state.harness.piRpcSessionIdByCockpitId;
  const registered = activeIds.some(
    (id) => (cockpitSessionId === null || id === cockpitSessionId) && mapping[id] === rpcSessionId,
  );
  if (!registered) return null;
  return selectPiStatuses(state)[rpcSessionId] ?? null;
}
