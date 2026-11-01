import type { AppDispatch, RootState } from "../store";
import {
  getToolBoundaryGuardEnabled,
  setToolBoundaryGuardEnabled,
} from "../../services/toolBoundaryGuard";
import { piRpcSlice } from "../../features/session-interaction/state/piRpcSlice";

let nextRequestId = 0;

// No value means read the confirmed runtime value. Retry passes the failed desired
// value explicitly. Never sample the selected session after awaiting IO.
export const applyToolBoundaryGuard =
  (sessionId: string, cockpitSessionId: number, enabled?: boolean) =>
  async (dispatch: AppDispatch, getState: () => RootState): Promise<void> => {
    const session = getState().piRpc.sessions[sessionId];
    if (
      !session?.isConnected ||
      session.status === "connecting" ||
      session.toolBoundaryGuard?.applying ||
      session.connectionGeneration === undefined ||
      getState().harness.piRpcSessionIdByCockpitId[cockpitSessionId] !== sessionId
    )
      return;
    const generation = session.connectionGeneration;
    const requestId = ++nextRequestId;
    const desired = enabled;
    const identity = { sessionId, generation, requestId };
    dispatch(piRpcSlice.actions.toolBoundaryGuardRequested({ ...identity, desired }));
    try {
      const confirmed =
        desired === undefined
          ? await getToolBoundaryGuardEnabled(sessionId)
          : await setToolBoundaryGuardEnabled(sessionId, desired);
      if (typeof confirmed !== "boolean") throw new Error("Missing runtime guard acknowledgment");
      if (getState().harness.piRpcSessionIdByCockpitId[cockpitSessionId] !== sessionId) {
        throw new Error("Originating session mapping changed; refresh or retry in that session");
      }
      dispatch(piRpcSlice.actions.toolBoundaryGuardSettled({ ...identity, enabled: confirmed }));
    } catch (error) {
      dispatch(
        piRpcSlice.actions.toolBoundaryGuardSettled({
          ...identity,
          error: `Tool-boundary guard update failed; last confirmed value retained. Retry in this cockpit. ${String(error)}`,
        }),
      );
    }
  };
