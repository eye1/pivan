import type { AppDispatch } from "../../../store/store";
import { tracePerformance } from "../../../lib/performanceTrace";
import { runHarnessGitCleanup } from "./gitThunks";
import { createHarnessCleanupScheduler } from "../application/cleanupScheduling";
import { gitClock } from "../adapters/clock";

export { HARNESS_CLEANUP_STARTUP_DELAY_MS } from "../application/cleanupScheduling";
const scheduler = createHarnessCleanupScheduler(gitClock, tracePerformance);
const cleanup = (dispatch: AppDispatch) => (reasonPath: string) => {
  dispatch(runHarnessGitCleanup({ reasonPath }));
};
export function scheduleHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  delayMs: number,
): void {
  scheduler.schedule(cleanup(dispatch), reasonPath, delayMs);
}
export function requestHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  options: { bypassCooldown?: boolean } = {},
): void {
  scheduler.request(cleanup(dispatch), reasonPath, options.bypassCooldown);
}
export function resetHarnessGitCleanupScheduler(): void {
  scheduler.reset();
}
