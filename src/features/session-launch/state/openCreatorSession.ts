import {
  notificationPush,
  sidebarViewChanged,
  type Notification,
} from "../../../store/slices/uiPrefsSlice";
import type { AppDispatch, RootState } from "../../../store/store";

/** Only the notification's explicit Open gesture has navigation authority. */
export const openCreatorSession =
  (
    target: NonNullable<Notification["openCreator"]>,
    selectSession: ((sessionId: string, options: { showSession: boolean }) => void) | null,
  ) =>
  (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState();
    if (
      !selectSession ||
      state.workspace.summary?.root !== target.workspaceRoot ||
      !state.harness.piRpcSessionIds.includes(target.cockpitSessionId) ||
      state.harness.piRpcSessionIdByCockpitId[target.cockpitSessionId] !== target.rpcSessionId
    ) {
      dispatch(
        notificationPush({
          id: `creator-open-stale-${target.rpcSessionId}`,
          type: "warning",
          message:
            "This creator session is no longer available in the current workspace. Inspect AI Sessions/history; no replacement was launched.",
        }),
      );
      return false;
    }
    dispatch(sidebarViewChanged("pi-sessions"));
    // The provider owns local tab/focus/draft continuity as well as Redux intent.
    // Reuse the same user gesture as Sidebar rows; Redux-only navigation is incomplete.
    selectSession(target.rpcSessionId, { showSession: true });
    return true;
  };
