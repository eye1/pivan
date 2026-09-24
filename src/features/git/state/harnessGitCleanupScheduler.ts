import type { AppDispatch } from "../../../store/store";
import type { WorkspaceAutoSyncPreference } from "../../../shared/workspaceAutoSync";
import { tracePerformance } from "../../../lib/performanceTrace";
import { runHarnessGitCleanup } from "./gitThunks";
import { createHarnessCleanupScheduler } from "../application/cleanupScheduling";
import { gitClock } from "../adapters/clock";

export { HARNESS_CLEANUP_STARTUP_DELAY_MS } from "../application/cleanupScheduling";
const scheduler = createHarnessCleanupScheduler(gitClock, tracePerformance);
const cleanup =
  (dispatch: AppDispatch, request?: WorkspaceAutoSyncPreference) => (reasonPath: string) => {
    dispatch(runHarnessGitCleanup({ reasonPath, ...(request ? { request } : {}) }));
  };
export function scheduleHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  delayMs: number,
  request?: WorkspaceAutoSyncPreference,
): void {
  scheduler.schedule(cleanup(dispatch, request), reasonPath, delayMs);
}
export function requestHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  options: { bypassCooldown?: boolean; request?: WorkspaceAutoSyncPreference } = {},
): void {
  scheduler.request(cleanup(dispatch, options.request), reasonPath, options.bypassCooldown);
}
export function resetHarnessGitCleanupScheduler(): void {
  scheduler.reset();
}
