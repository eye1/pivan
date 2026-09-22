import { piSessionStatusClass } from "../../session-launch/domain/shellModel";
import { parseKanbanPiSessionLink } from "../model/kanbanScheduler";
import type { RootState } from "../../../store/store";
import { selectActivePiRpcCockpitSessionIds } from "../../../store/selectors/harnessSelectors";
import { selectPiStatuses } from "../../session-interaction/state/piRpcSelectors";

/** Recorded identity plus current registration, never selection, locks or session history. */
export function selectKanbanDispatcherSession(
  state: RootState,
  piSession: string | null | undefined,
): { rpcSessionId: string; cockpitSessionId: number; status: string } | null {
  // Reject malformed partial cockpit links instead of treating them as RPC-only identity.
  if (!piSession || !/^\S+(?:\s+cockpit:\d+)?$/.test(piSession.trim())) return null;
  const { rpcSessionId, cockpitSessionId } = parseKanbanPiSessionLink(piSession);
  if (!rpcSessionId) return null;
  const activeIds = selectActivePiRpcCockpitSessionIds(state);
  const mapping = state.harness.piRpcSessionIdByCockpitId;
  const registeredId = activeIds.find(
    (id) => (cockpitSessionId === null || id === cockpitSessionId) && mapping[id] === rpcSessionId,
  );
  if (registeredId === undefined) return null;
  const status = selectPiStatuses(state)[rpcSessionId];
  if (!status || piSessionStatusClass(status) === "pi-session-tab-status-unknown") return null;
  return { rpcSessionId, cockpitSessionId: registeredId, status };
}

export function selectKanbanDispatcherStatus(
  state: RootState,
  piSession: string | null | undefined,
): string | null {
  return selectKanbanDispatcherSession(state, piSession)?.status ?? null;
}
