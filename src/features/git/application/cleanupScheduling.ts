import type { GitClock, GitTrace } from "./statusRuntime";

export const HARNESS_CLEANUP_STARTUP_DELAY_MS = 1000;
/** Debounce the latest reason; cooldown is measured from dispatch, not completion. */
export function createHarnessCleanupScheduler(clock: GitClock, trace: GitTrace) {
  let lastAttempt = Number.NEGATIVE_INFINITY;
  let cancelScheduled: (() => void) | null = null;
  let scheduledReason: string | null = null;
  function cancel() {
    cancelScheduled?.();
    cancelScheduled = null;
    scheduledReason = null;
  }
  function run(cleanup: (reason: string) => void, reasonPath: string) {
    lastAttempt = clock.now();
    trace("harnessGitCleanupDispatch", { reasonPath });
    cleanup(reasonPath);
  }
  function schedule(cleanup: (reason: string) => void, reasonPath: string, delayMs: number) {
    scheduledReason = reasonPath;
    cancelScheduled?.();
    trace("harnessGitCleanupSchedule", { reasonPath, delayMs });
    cancelScheduled = clock.schedule(() => {
      cancelScheduled = null;
      const reason = scheduledReason ?? reasonPath;
      scheduledReason = null;
      run(cleanup, reason);
    }, delayMs);
  }
  return {
    schedule,
    request(cleanup: (reason: string) => void, reason: string, bypassCooldown = false) {
      const remaining = lastAttempt + 5 * 60_000 - clock.now();
      if (bypassCooldown || remaining <= 0) {
        cancel();
        run(cleanup, reason);
      } else schedule(cleanup, reason, remaining);
    },
    reset() {
      cancel();
      lastAttempt = Number.NEGATIVE_INFINITY;
    },
  };
}

export function createHarnessRefreshScheduler(capabilities: {
  now(): number;
  every(callback: () => void, delayMs: number): () => void;
  trace: GitTrace;
}) {
  let lastAttempt = Number.NEGATIVE_INFINITY;
  let cancelInterval: (() => void) | null = null;
  function stop() {
    cancelInterval?.();
    cancelInterval = null;
    lastAttempt = Number.NEGATIVE_INFINITY;
  }
  return {
    markAttempt() {
      lastAttempt = capabilities.now();
    },
    stop,
    start(
      enabled: boolean,
      snapshot: () => { workspaceRoot: string | null; running: boolean },
      tick: (root: string, reason: string) => void,
    ) {
      stop();
      if (!enabled) return;
      cancelInterval = capabilities.every(() => {
        const state = snapshot();
        if (!state.workspaceRoot || state.running) return;
        const elapsedSinceAttempt = capabilities.now() - lastAttempt;
        if (elapsedSinceAttempt < 60_000) {
          capabilities.trace("harnessGitRefreshSkip", { elapsedSinceAttempt });
          return;
        }
        capabilities.trace("harnessGitRefreshTick", { reasonPath: "scheduled-refresh" });
        tick(state.workspaceRoot, "scheduled-refresh");
      }, 60_000);
    },
  };
}
