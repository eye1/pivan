import type {
  CiMonitorSnapshot,
  LocalCiHistoryErrorRequest,
  StartCiMonitorSchedulerRequest,
} from "../../../shared/monitoring";

export type LocalMonitorCapabilities = {
  subscribe: (receive: (snapshot: CiMonitorSnapshot) => void) => Promise<() => void>;
  start: (request: StartCiMonitorSchedulerRequest) => Promise<void>;
  stop: () => Promise<void>;
  recordHistoryError: (request: LocalCiHistoryErrorRequest) => Promise<void>;
  checkedAt: () => string;
  sweepStarted: () => void;
  snapshotReceived: (snapshot: CiMonitorSnapshot) => void;
  sweepFailed: (result: { checkedAt: string; error: string }) => void;
};

/** One selected-workspace lifetime. Native owns cadence/execution; this owns subscription ordering and facts. */
export function observeLocalMonitor(
  request: StartCiMonitorSchedulerRequest,
  ports: LocalMonitorCapabilities,
): () => void {
  let cancelled = false;
  let unlisten: (() => void) | null = null;

  const recordError = (
    monitorStage: "scheduler-start" | "snapshot-listener",
    summary: string,
    error: string,
  ) => {
    void ports
      .recordHistoryError({ workspaceRoot: request.workspaceRoot, monitorStage, summary, error })
      .catch(() => undefined);
  };
  const startFailed = (error: unknown) => {
    if (cancelled) return;
    const message = error instanceof Error ? error.message : String(error);
    recordError("scheduler-start", "Local harness check scheduler could not start", message);
    ports.sweepFailed({ checkedAt: ports.checkedAt(), error: message });
  };

  ports.sweepStarted();
  ports
    .subscribe((snapshot) => {
      if (cancelled || snapshot.workspaceRoot !== request.workspaceRoot) return;
      ports.snapshotReceived(snapshot);
    })
    .then((fn) => {
      if (cancelled) {
        fn();
        return;
      }
      unlisten = fn;
      return ports.start(request).catch(startFailed);
    })
    .catch((error: unknown) => {
      if (cancelled) return;
      const message = error instanceof Error ? error.message : String(error);
      recordError(
        "snapshot-listener",
        "Local harness check snapshot listener could not start",
        message,
      );
      ports.sweepFailed({ checkedAt: ports.checkedAt(), error: message });
    });

  return () => {
    cancelled = true;
    unlisten?.();
    void ports.stop();
  };
}
