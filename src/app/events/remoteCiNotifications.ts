import { onRemoteCiNotificationSession } from "../../services/remoteCiMonitor";
import type { AppDispatch, RootState } from "../../store/store";
import { piRpcSessionRegistered } from "../../store/slices/harnessSlice";
import { taskRemembered } from "../../store/slices/sessionsSlice";
import {
  sessionConnecting,
  sessionConnected,
  sessionPathUpdated,
} from "../../features/session-interaction/state/piRpcSlice";

/** Native resume facts only: no task refresh, scheduler writes or UI intent. */
export function listenForNotificationSessions(dispatch: AppDispatch, getState: () => RootState) {
  let disposed = false;
  const registration = onRemoteCiNotificationSession((session) => {
    if (disposed || getState().workspace.summary?.root !== session.workspaceRoot) return;
    const existing = getState().harness.piRpcSessionIdByCockpitId[session.cockpitSessionId];
    if (existing && existing !== session.rpcSessionId) return;
    dispatch(sessionConnecting(session.rpcSessionId));
    dispatch(sessionConnected(session.rpcSessionId));
    dispatch(sessionPathUpdated({ sessionId: session.rpcSessionId, sessionPath: session.history }));
    dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: session.cockpitSessionId,
        rpcSessionId: session.rpcSessionId,
        label: session.label,
      }),
    );
    dispatch(taskRemembered({ sessionId: session.cockpitSessionId, taskPath: session.taskPath }));
  });
  return () => {
    disposed = true;
    void registration.then((unlisten) => unlisten());
  };
}
