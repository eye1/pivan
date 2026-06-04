import type { AppDispatch } from "./store";
import { tracePerformance } from "../lib/performanceTrace";
import { runHarnessGitCleanup } from "./thunks/gitThunks";

const HARNESS_CLEANUP_COOLDOWN_MS = 5 * 60 * 1000;
export const HARNESS_CLEANUP_STARTUP_DELAY_MS = 1000;

let lastHarnessCleanupAttemptAt = Number.NEGATIVE_INFINITY;
let scheduledHarnessCleanup: ReturnType<typeof setTimeout> | null = null;
let scheduledHarnessCleanupReasonPath: string | null = null;

function dispatchHarnessCleanup(dispatch: AppDispatch, reasonPath: string): void {
  lastHarnessCleanupAttemptAt = Date.now();
  tracePerformance("harnessGitCleanupDispatch", { reasonPath });
  dispatch(runHarnessGitCleanup({ reasonPath }));
}

export function scheduleHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  delayMs: number,
): void {
  scheduledHarnessCleanupReasonPath = reasonPath;
  if (scheduledHarnessCleanup !== null) {
    clearTimeout(scheduledHarnessCleanup);
  }
  tracePerformance("harnessGitCleanupSchedule", { reasonPath, delayMs });
  scheduledHarnessCleanup = setTimeout(() => {
    scheduledHarnessCleanup = null;
    const scheduledReasonPath = scheduledHarnessCleanupReasonPath ?? reasonPath;
    scheduledHarnessCleanupReasonPath = null;
    dispatchHarnessCleanup(dispatch, scheduledReasonPath);
  }, delayMs);
}

export function requestHarnessGitCleanup(
  dispatch: AppDispatch,
  reasonPath: string,
  options: { bypassCooldown?: boolean } = {},
): void {
  if (options.bypassCooldown) {
    if (scheduledHarnessCleanup !== null) {
      clearTimeout(scheduledHarnessCleanup);
      scheduledHarnessCleanup = null;
      scheduledHarnessCleanupReasonPath = null;
    }
    dispatchHarnessCleanup(dispatch, reasonPath);
    return;
  }

  const now = Date.now();
  const remainingMs = lastHarnessCleanupAttemptAt + HARNESS_CLEANUP_COOLDOWN_MS - now;
  if (remainingMs <= 0) {
    if (scheduledHarnessCleanup !== null) {
      clearTimeout(scheduledHarnessCleanup);
      scheduledHarnessCleanup = null;
      scheduledHarnessCleanupReasonPath = null;
    }
    dispatchHarnessCleanup(dispatch, reasonPath);
    return;
  }
  scheduleHarnessGitCleanup(dispatch, reasonPath, remainingMs);
}

export function resetHarnessGitCleanupScheduler(): void {
  if (scheduledHarnessCleanup !== null) {
    clearTimeout(scheduledHarnessCleanup);
    scheduledHarnessCleanup = null;
  }
  scheduledHarnessCleanupReasonPath = null;
  lastHarnessCleanupAttemptAt = Number.NEGATIVE_INFINITY;
}
