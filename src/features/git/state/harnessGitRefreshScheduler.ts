import type { AppDispatch, RootState } from "../../../store/store";
import type { runHarnessGitCleanup } from "./gitThunks";
import { selectWorkspaceAutoSyncEnabled } from "../../../store/selectors/uiPrefsSelectors";
import { tracePerformance } from "../../../lib/performanceTrace";
import { requestStaleDevProcessCleanup } from "../../../store/staleDevProcessCleanupScheduler";
import { createHarnessRefreshScheduler } from "../application/cleanupScheduling";

const scheduler = createHarnessRefreshScheduler({
  now: () => Date.now(),
  every: (callback, delay) => {
    const timer = setInterval(callback, delay);
    return () => clearInterval(timer);
  },
  trace: tracePerformance,
});
export function markNativeGitSyncAttempt(): void {
  scheduler.markAttempt();
}
export function startScheduledHarnessGitRefresh(
  dispatch: AppDispatch,
  getState: () => RootState,
  cleanup: typeof runHarnessGitCleanup,
): void {
  scheduler.start(
    selectWorkspaceAutoSyncEnabled(getState()),
    () => {
      const state = getState();
      return {
        workspaceRoot: selectWorkspaceAutoSyncEnabled(state)
          ? (state.workspace.summary?.root ?? null)
          : null,
        running: state.git.isGitSyncRunning,
      };
    },
    (root, reasonPath) => {
      void requestStaleDevProcessCleanup(dispatch, root, { reason: reasonPath });
      dispatch(cleanup({ reasonPath }));
    },
  );
}
export function stopScheduledHarnessGitRefresh(): void {
  scheduler.stop();
}
