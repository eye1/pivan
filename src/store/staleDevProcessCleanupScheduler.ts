import type { AppDispatch } from "./store";
import { cleanupStaleDevProcesses } from "../services/devProcessCleanup";
import { notificationPush } from "./slices/uiPrefsSlice";
import { tracePerformance } from "../lib/performanceTrace";

const STALE_DEV_PROCESS_CLEANUP_COOLDOWN_MS = 10 * 60_000;
const STALE_DEV_PROCESS_CLEANUP_OPT_OUT_KEY = "repohub-gui.disable-stale-dev-process-cleanup";

let lastCleanupAttemptAt = Number.NEGATIVE_INFINITY;
let cleanupInFlight = false;

export interface StaleDevProcessCleanupOptions {
  bypassCooldown?: boolean;
  reason?: string;
}

function isStaleDevProcessCleanupOptedOut(): boolean {
  const localValue = safeLocalStorageGet(STALE_DEV_PROCESS_CLEANUP_OPT_OUT_KEY);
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
    if (result.disabled) return;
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

function safeLocalStorageGet(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function isTruthyFlag(value: string | undefined | null): boolean {
  if (value === undefined || value === null) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}
