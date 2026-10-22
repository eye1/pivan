import type { LogTailSnapshot } from "../../../shared/logTail";
const LOG_REFRESH_INTERVAL_MS = 1000;
const reads = new Map<string, Promise<LogTailSnapshot | null>>();

// Serialize even across hide/remount/toggle disposal; native reads cannot be
// aborted by Tauri. A canceled queued callback does no IO or publication.
function serializedLogRead(key: string, read: () => Promise<LogTailSnapshot | null>) {
  const previous = reads.get(key) ?? Promise.resolve(null);
  const current = previous.catch(() => null).then(read);
  reads.set(key, current);
  void current
    .finally(() => {
      if (reads.get(key) === current) reads.delete(key);
    })
    .catch(() => {});
  return current;
}
export function startLogRefresh(options: {
  key: string;
  automatic: boolean;
  read: () => Promise<LogTailSnapshot | null>;
  publish: (snapshot: LogTailSnapshot) => void;
  schedule: (callback: () => void, delay: number) => ReturnType<typeof setTimeout>;
  cancel: (timer: ReturnType<typeof setTimeout>) => void;
}) {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    const snapshot = await serializedLogRead(options.key, () =>
      disposed ? Promise.resolve(null) : options.read(),
    );
    if (disposed) return;
    if (snapshot) options.publish(snapshot);
    // An ineligible native readback can precede/coalesce WebKit's visibility
    // event. Recheck eligibility at normal cadence, without admitting log IO.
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
