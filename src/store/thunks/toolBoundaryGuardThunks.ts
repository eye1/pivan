import type { AppDispatch, RootState } from "../store";
import { setToolBoundaryGuardEnabled } from "../../services/toolBoundaryGuard";
import {
  toolBoundaryGuardApplyStarted,
  toolBoundaryGuardApplied,
  toolBoundaryGuardApplyFailed,
  notificationPush,
} from "../slices/uiPrefsSlice";

// With no argument, hydrate/retry the saved preference. Redux busy state prevents
// overlapping startup/user changes, even if Settings is closed and reopened.
export const applyToolBoundaryGuard =
  (enabled?: boolean) =>
  async (dispatch: AppDispatch, getState: () => RootState): Promise<void> => {
    const prefs = getState().uiPrefs;
    if (prefs.toolBoundaryGuardApplying) return;
    const next = enabled ?? prefs.toolBoundaryGuardEnabled;
    dispatch(toolBoundaryGuardApplyStarted());
    try {
      await setToolBoundaryGuardEnabled(next);
      dispatch(toolBoundaryGuardApplied(next));
    } catch (error) {
      const message = `Tool-boundary guard update failed; preference unchanged. Retry in App Settings. ${String(error)}`;
      dispatch(toolBoundaryGuardApplyFailed(message));
      dispatch(notificationPush({ id: "tool-boundary-guard", type: "error", message }));
    }
  };
