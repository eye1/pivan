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
