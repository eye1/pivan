/** Clock is supplied by the outer adapter; disposal cancels only queued frontend work. */
export interface WatcherClock {
  now(): number;
  schedule(callback: () => void, delayMs: number): () => void;
}
interface WatcherTiming {
  targetName: string;
  delayMs: number;
  maxWaitMs: number | null;
}
export interface WatcherQueueObserver {
  scheduled(timing: WatcherTiming): void;
  dispatched(timing: WatcherTiming, durationMs: number, metadata: Record<string, unknown>): void;
}

/** Keyed quiet-window coalescing, optionally bounded from the first event in a burst. */
export function createWatcherQueue(clock: WatcherClock, observer: WatcherQueueObserver) {
  const schedules = new Map<string, { cancel: () => void; firstScheduledAt: number }>();
  let disposed = false;
  return {
    schedule(
      targetName: string,
      work: () => void,
      delayMs = 50,
      maxWaitMs: number | null = 250,
      metadata?: () => Record<string, unknown>,
    ) {
      if (disposed) return;
      const previous = schedules.get(targetName);
      previous?.cancel();
      const now = clock.now();
      const firstScheduledAt = previous?.firstScheduledAt ?? now;
      const remaining =
        maxWaitMs === null ? delayMs : Math.max(0, maxWaitMs - (now - firstScheduledAt));
      const timing = { targetName, delayMs: Math.min(delayMs, remaining), maxWaitMs };
      observer.scheduled(timing);
      const cancel = clock.schedule(() => {
        if (disposed) return;
        schedules.delete(targetName);
        const startedAt = clock.now();
        const extraMetadata = metadata?.() ?? {};
        work();
        observer.dispatched(timing, clock.now() - startedAt, extraMetadata);
      }, timing.delayMs);
      schedules.set(targetName, { cancel, firstScheduledAt });
    },
    dispose() {
      disposed = true;
      for (const { cancel } of schedules.values()) cancel();
      schedules.clear();
    },
  };
}
