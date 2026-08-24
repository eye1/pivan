import type { AppDispatch, RootState } from "./store";
import type { runHarnessGitCleanup } from "./thunks/gitThunks";
import { isNativePiGitSyncEnabled } from "../lib/nativeGitSync";
import { tracePerformance } from "../lib/performanceTrace";
import { requestStaleDevProcessCleanup } from "./staleDevProcessCleanupScheduler";

/**
 * Scheduled native harness/control git refresh.
 *
 * The existing native git sync lane is primarily event-driven (Pi lifecycle
 * flushes, file-watcher pending paths, startup cleanup, opportunistic cleanup).
 * This scheduler adds a minimum scheduled opportunity to run that same safe
 * sync behavior about once per minute while Pivan is open and a workspace is
 * loaded, so local harness/control state stays fresh without requiring a new
 * file edit trigger.
 *
 * Contract:
 * - Runs only when native Pi git sync is enabled for the build/launch.
 * - Each tick is gated on a workspace root being loaded and no sync in flight.
 * - A tick is skipped if any relevant native sync attempt (cleanup or Pi
 *   turn-done flush) already ran within {@link HARNESS_REFRESH_SKIP_WINDOW_MS}.
 * - The tick reuses {@link runHarnessGitCleanup} rather than duplicating
 *   commit/push logic, so all existing dirty/conflict skip-and-notify safety
 *   and `repos/**`/reviewed-deliverable exclusions remain in force.
 */

type RunHarnessGitCleanup = typeof runHarnessGitCleanup;

const HARNESS_REFRESH_INTERVAL_MS = 60_000;
const HARNESS_REFRESH_SKIP_WINDOW_MS = 60_000;
const SCHEDULED_REFRESH_REASON = "scheduled-refresh";

let lastNativeGitSyncAttemptAt = Number.NEGATIVE_INFINITY;
let refreshInterval: ReturnType<typeof setInterval> | null = null;

/**
 * Mark that a relevant native git sync attempt is starting. Called by both the
 * cleanup thunk and the Pi turn-done flush thunk once they have passed their
 * gating checks, so the scheduled refresh can skip for the skip window.
 */
export function markNativeGitSyncAttempt(): void {
  lastNativeGitSyncAttemptAt = Date.now();
}

/**
 * Start the scheduled refresh interval. Safe to call repeatedly; restarts the
 * interval. No-op when native Pi git sync is disabled for the build/launch.
 *
 * The interval self-gates per tick on a loaded workspace root, no sync in
 * flight, and the skip window. Lifecycle wiring starts this scheduler once a
 * workspace root is available, including roots loaded after app mount.
 */
export function startScheduledHarnessGitRefresh(
  dispatch: AppDispatch,
  getState: () => RootState,
  runHarnessGitCleanup: RunHarnessGitCleanup,
): void {
  stopScheduledHarnessGitRefresh();
  if (!isNativePiGitSyncEnabled()) return;

  refreshInterval = setInterval(() => {
    const state = getState();
    const workspaceRoot = state.workspace.summary?.root ?? null;
    if (!workspaceRoot) return;
    if (state.git.isGitSyncRunning) return;

    const now = Date.now();
    const elapsedSinceAttempt = now - lastNativeGitSyncAttemptAt;
    if (elapsedSinceAttempt < HARNESS_REFRESH_SKIP_WINDOW_MS) {
      tracePerformance("harnessGitRefreshSkip", { elapsedSinceAttempt });
      return;
    }

    tracePerformance("harnessGitRefreshTick", { reasonPath: SCHEDULED_REFRESH_REASON });
    void requestStaleDevProcessCleanup(dispatch, workspaceRoot, {
      reason: SCHEDULED_REFRESH_REASON,
    });
    dispatch(runHarnessGitCleanup({ reasonPath: SCHEDULED_REFRESH_REASON }));
  }, HARNESS_REFRESH_INTERVAL_MS);
}

/** Stop the scheduled refresh interval and reset scheduler-local attempt state. */
export function stopScheduledHarnessGitRefresh(): void {
  if (refreshInterval !== null) {
    clearInterval(refreshInterval);
    refreshInterval = null;
  }
  lastNativeGitSyncAttemptAt = Number.NEGATIVE_INFINITY;
}
