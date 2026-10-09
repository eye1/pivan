import type { AppDispatch } from "./store";
import { observeJob } from "../lib/schedulerObservations";
import { cleanupStaleDevProcesses } from "../services/devProcessCleanup";
import { notificationPush } from "./slices/uiPrefsSlice";
import { tracePerformance } from "../lib/performanceTrace";
import { getPivanStorageItem } from "../lib/pivanStorage";

const STALE_DEV_PROCESS_CLEANUP_COOLDOWN_MS = 10 * 60_000;
const STALE_DEV_PROCESS_CLEANUP_OPT_OUT_KEY = "disable-stale-dev-process-cleanup";

let lastCleanupAttemptAt = Number.NEGATIVE_INFINITY;
let cleanupInFlight = false;

export interface StaleDevProcessCleanupOptions {
  bypassCooldown?: boolean;
  reason?: string;
}

function isStaleDevProcessCleanupOptedOut(): boolean {
  const localValue = getPivanStorageItem(STALE_DEV_PROCESS_CLEANUP_OPT_OUT_KEY);
  if (isTruthyFlag(localValue)) return true;
  const buildValue = import.meta.env.VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP;
  return isTruthyFlag(buildValue);
}

export function resetStaleDevProcessCleanupScheduler(): void {
  lastCleanupAttemptAt = Number.NEGATIVE_INFINITY;
  cleanupInFlight = false;
}

export async function requestStaleDevProcessCleanup(
  dispatch: AppDispatch,
  workspaceRoot: string | null | undefined,
  options: StaleDevProcessCleanupOptions = {},
): Promise<void> {
  if (!workspaceRoot) return;
  if (isStaleDevProcessCleanupOptedOut()) {
    observeJob("process-cleanup", workspaceRoot).active(false);
    tracePerformance("staleDevProcessCleanupSkip", { reason: "opt-out" });
    return;
  }
  if (cleanupInFlight) {
    tracePerformance("staleDevProcessCleanupSkip", { reason: "in-flight" });
    return;
  }

  const now = Date.now();
  const elapsedSinceAttempt = now - lastCleanupAttemptAt;
  if (!options.bypassCooldown && elapsedSinceAttempt < STALE_DEV_PROCESS_CLEANUP_COOLDOWN_MS) {
    tracePerformance("staleDevProcessCleanupSkip", {
      reason: "cooldown",
      elapsedSinceAttempt,
    });
    return;
  }

  cleanupInFlight = true;
  lastCleanupAttemptAt = now;
  const reason = options.reason ?? "scheduled";
  const observer = observeJob("process-cleanup", workspaceRoot);
  const attempt = observer.start();
  try {
    tracePerformance("staleDevProcessCleanupStart", { reason });
    const result = await cleanupStaleDevProcesses(workspaceRoot);
    tracePerformance("staleDevProcessCleanupEnd", {
      reason,
      ok: result.errors.length === 0,
      stoppedGroupCount: result.stoppedGroupCount,
      skippedGroupCount: result.skippedGroupCount,
      reclaimedRssKb: result.reclaimedRssKb,
      disabled: result.disabled,
    });
    observer.finish(
      attempt,
      result.disabled ? "cancelled" : result.errors.length > 0 ? "failure" : "success",
    );
    if (result.disabled) {
      observer.active(false);
      return;
    }
    if (result.stoppedGroupCount > 0) {
      dispatch(
        notificationPush({
          id: `stale-dev-process-cleanup:${Date.now()}`,
          type: "info",
          message: `Cleaned stale dev processes: ${result.summary}`,
          autoDismissMs: 10_000,
        }),
      );
    }
    if (result.errors.length > 0) {
      dispatch(
        notificationPush({
          id: `stale-dev-process-cleanup:error:${Date.now()}`,
          type: "warning",
          message: `Stale dev-process cleanup needs review: ${result.errors.join("; ")}`,
        }),
      );
    }
  } catch (error) {
    observer.finish(attempt, "failure");
    tracePerformance("staleDevProcessCleanupEnd", { reason, ok: false });
    const message = error instanceof Error ? error.message : String(error);
    dispatch(
      notificationPush({
        id: `stale-dev-process-cleanup:error:${Date.now()}`,
        type: "warning",
        message: `Stale dev-process cleanup failed: ${message}`,
      }),
    );
  } finally {
    cleanupInFlight = false;
  }
}

function isTruthyFlag(value: string | undefined | null): boolean {
  if (value === undefined || value === null) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}
