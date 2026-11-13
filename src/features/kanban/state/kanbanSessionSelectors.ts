import { createSelector } from "@reduxjs/toolkit";
import { piSessionStatusClass } from "../../session-launch/domain/shellModel";
import { resolveKanbanLiveSession } from "../model/kanbanScheduler";
import type { RootState } from "../../../store/store";
import { selectActivePiRpcCockpitSessionIds } from "../../../store/selectors/harnessSelectors";
import { selectPiStatuses } from "../../session-interaction/state/piRpcSelectors";

/** Preserve path-map identity across activity-only updates. */
export const selectKanbanSessionPaths = createSelector(
  [(state: RootState) => state.piRpc.sessions],
  (sessions): Record<string, string | null> =>
    Object.fromEntries(
      Object.entries(sessions).map(([rpc, session]) => [rpc, session.activeSessionPath ?? null]),
    ),
  {
    memoizeOptions: {
      resultEqualityCheck: (a, b) =>
        Object.keys(a).length === Object.keys(b).length &&
        Object.keys(a).every((rpc) => a[rpc] === b[rpc]),
    },
  },
);

/** Recorded or exact-file identity plus current connection, never selection or assignment. */
export function selectKanbanDispatcherSession(
  state: RootState,
  piSession: string | null | undefined,
  piSessionPath?: string | null,
): { rpcSessionId: string; cockpitSessionId: number; status: string } | null {
  const session = resolveKanbanLiveSession(
    piSession,
    piSessionPath,
    selectActivePiRpcCockpitSessionIds(state),
    state.harness.piRpcSessionIdByCockpitId,
    selectKanbanSessionPaths(state),
  );
  if (!session) return null;
  const status = selectPiStatuses(state)[session.rpcSessionId];
  if (!status || piSessionStatusClass(status) === "pi-session-tab-status-unknown") return null;
  return { ...session, status };
}

export function selectKanbanDispatcherStatus(
  state: RootState,
  piSession: string | null | undefined,
  piSessionPath?: string | null,
): string | null {
  return selectKanbanDispatcherSession(state, piSession, piSessionPath)?.status ?? null;
}
