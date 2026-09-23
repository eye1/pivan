import type { MultiRepoGitStatus } from "../../../shared/git";

export interface GitClock {
  now(): number;
  elapsed(): number;
  schedule(callback: () => void, delayMs: number): () => void;
}
export type GitTrace = (event: string, metadata: Record<string, string | number | boolean>) => void;
export type StatusRequest = { background?: boolean; throttle?: boolean } | undefined;
export interface StatusFacts {
  generation(): number;
  loading(): void;
  inventoryLoading(): void;
  loaded(status: MultiRepoGitStatus, background: boolean): void;
  failed(error: unknown): void;
  request(arg: StatusRequest): void;
}

/** One app-session runtime, shared across thunk calls, just like the original
 * module lifetime. Workspace generation rejects stale scans, not native work.
 * Coalesced callers return immediately; only the admitted caller awaits reruns.
 */
export function createGitStatusRuntime(capabilities: {
  clock: GitClock;
  trace: GitTrace;
  list(): Promise<MultiRepoGitStatus>;
}) {
  const { clock, trace } = capabilities;
  let inFlight = false;
  let rerunRequested = false;
  let lastStartedAt = Number.NEGATIVE_INFINITY;
  let cancelScheduled: (() => void) | null = null;

  return {
    async refresh(arg: StatusRequest, facts: StatusFacts): Promise<void> {
      const initialBackground = Boolean(arg?.background);
      const shouldThrottle = Boolean(arg?.throttle);
      if (!shouldThrottle && cancelScheduled !== null) {
        cancelScheduled();
        cancelScheduled = null;
      }
      if (shouldThrottle) {
        const remainingMs = lastStartedAt + 10_000 - clock.now();
        if (remainingMs > 0) {
          if (cancelScheduled === null) {
            trace("gitStatusThrottled", { delayMs: remainingMs });
            cancelScheduled = clock.schedule(() => {
              cancelScheduled = null;
              facts.request({ background: true, throttle: true });
            }, remainingMs);
          } else trace("gitStatusThrottleCoalesced", { delayMs: remainingMs });
          return;
        }
      }
      if (inFlight) {
        rerunRequested = true;
        trace("gitStatusCoalesced", { background: initialBackground });
        return;
      }
      if (!initialBackground) facts.loading();
      inFlight = true;
      let scanCount = 0;
      let generation = facts.generation();
      try {
        do {
          rerunRequested = false;
          const background = initialBackground || scanCount > 0;
          scanCount += 1;
          lastStartedAt = clock.now();
          const startedAt = clock.elapsed();
          trace("gitStatusStart", { background, throttled: shouldThrottle });
          generation = facts.generation();
          facts.inventoryLoading();
          const status = await capabilities.list();
          if (generation !== facts.generation()) {
            rerunRequested = true;
            continue;
          }
          trace("gitStatusEnd", {
            background,
            durationMs: Math.round(clock.elapsed() - startedAt),
            repoCount: status.length,
            fileCount: status.reduce((total, repo) => total + repo.files.length, 0),
          });
          facts.loaded(status, background);
        } while (rerunRequested);
      } catch (error) {
        if (generation === facts.generation()) facts.failed(error);
      } finally {
        inFlight = false;
        const rerun = rerunRequested;
        rerunRequested = false;
        if (rerun) facts.request({ background: true });
      }
    },
  };
}
