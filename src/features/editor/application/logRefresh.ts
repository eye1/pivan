import type { LogTailSnapshot } from "../../../shared/logTail";
const LOG_REFRESH_INTERVAL_MS = 1000;
const reads = new Map<string, Promise<LogTailSnapshot | null>>();

function serializedLogRead(key: string, read: () => Promise<LogTailSnapshot | null>) {
  const previous = reads.get(key) ?? Promise.resolve(null);
  const current = previous.catch(() => null).then(read);
  reads.set(key, current);
  const releaseIfCurrent = () => {
    if (reads.get(key) === current) reads.delete(key);
  };
  void current.then(releaseIfCurrent, releaseIfCurrent);
  return current;
}
type RefreshClock = {
  schedule(callback: () => void, delay: number): ReturnType<typeof setTimeout>;
  cancel(timer: ReturnType<typeof setTimeout>): void;
};

function startLogRefresh(
  options: RefreshClock & {
    key: string;
    automatic: boolean;
    read: () => Promise<LogTailSnapshot | null>;
    publish: (snapshot: LogTailSnapshot) => void;
  },
) {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    const snapshot = await serializedLogRead(options.key, () =>
      disposed ? Promise.resolve(null) : options.read(),
    );
    if (disposed) return;
    if (snapshot) options.publish(snapshot);
    if (options.automatic)
      timer = options.schedule(() => {
        void tick();
      }, LOG_REFRESH_INTERVAL_MS);
  };
  void tick();
  return () => {
    disposed = true;
    if (timer !== undefined) options.cancel(timer);
  };
}

export function wantsLogRefresh(tab: {
  autoRefresh: boolean;
  refreshRequest: number;
  refreshSettled: number;
}) {
  return tab.autoRefresh || tab.refreshRequest !== tab.refreshSettled;
}

export function observeLogRefresh(
  options: RefreshClock & {
    key: string;
    automatic: boolean;
    shouldRead: boolean;
    workspace: string;
    selectedRoot: string | undefined;
    documentVisible(): boolean;
    subscribe(listener: () => void): () => void;
    windowDisplayed(): Promise<boolean>;
    visibilityFailed(error: unknown): void;
    read(): Promise<LogTailSnapshot>;
    publish(snapshot: LogTailSnapshot): void;
    cancelled(): void;
  },
) {
  if (!options.shouldRead || options.selectedRoot !== options.workspace) return;
  let dispose: (() => void) | undefined;
  let cancelled = false;
  let disposed = false;
  let reportedVisibilityFailure = false;
  const nativeVisible = async () => {
    try {
      return await options.windowDisplayed();
    } catch (error) {
      if (!reportedVisibilityFailure) {
        reportedVisibilityFailure = true;
        options.visibilityFailed(error);
      }
      return false;
    }
  };
  const stop = () => {
    dispose?.();
    dispose = undefined;
    cancelled = true;
    options.cancelled();
  };
  const reconcile = () => {
    if (disposed) return;
    if (!options.documentVisible()) {
      stop();
      return;
    }
    if (dispose || (!options.automatic && cancelled)) return;
    let stopped = false;
    const stopRefresh = startLogRefresh({
      key: options.key,
      automatic: options.automatic,
      read: async () => {
        if (!(await nativeVisible()) || stopped || !options.documentVisible()) return null;
        const snapshot = await options.read();
        if (stopped || !options.documentVisible()) return null;
        if (!(await nativeVisible()) || stopped || !options.documentVisible()) return null;
        return snapshot;
      },
      publish: (snapshot) => {
        if (options.documentVisible()) options.publish(snapshot);
      },
      schedule: options.schedule,
      cancel: options.cancel,
    });
    dispose = () => {
      stopped = true;
      stopRefresh();
    };
  };
  const unsubscribe = options.subscribe(reconcile);
  reconcile();
  return () => {
    disposed = true;
    unsubscribe();
    stop();
  };
}
