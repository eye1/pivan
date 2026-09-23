import type {
  CiMonitorSnapshot,
  LocalCiHistoryErrorRequest,
  StartCiMonitorSchedulerRequest,
} from "../../../shared/monitoring";
import {
  classifyNetworkFailure,
  type NetworkFailureClassification,
} from "../domain/networkAvailability";

export type LocalMonitorCapabilities = {
  subscribe: (receive: (snapshot: CiMonitorSnapshot) => void) => Promise<() => void>;
  start: (request: StartCiMonitorSchedulerRequest) => Promise<void>;
  stop: () => Promise<void>;
  recordHistoryError: (request: LocalCiHistoryErrorRequest) => Promise<void>;
  now: () => number;
  checkedAt: () => string;
  sweepStarted: () => void;
  snapshotReceived: (snapshot: CiMonitorSnapshot) => void;
  sweepFailed: (result: { checkedAt: string; error: string }) => void;
  networkUnavailable: (classification: NetworkFailureClassification, sourceAction: string) => void;
  networkCleared: (checkedAt: number) => void;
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
    const classification = classifyNetworkFailure(error);
    if (classification) ports.networkUnavailable(classification, "CI monitor scheduler");
    ports.sweepFailed({ checkedAt: ports.checkedAt(), error: message });
  };

  ports.sweepStarted();
  ports
    .subscribe((snapshot) => {
      if (cancelled || snapshot.workspaceRoot !== request.workspaceRoot) return;
      ports.snapshotReceived(snapshot);
      const networkError = [
        ...(snapshot.workspaceHealth.source === "harness-control"
          ? [snapshot.workspaceHealth.error]
          : []),
        ...snapshot.prRecords.map((record) => record.error),
      ]
        .filter((error): error is string => Boolean(error))
        .map((error) => classifyNetworkFailure(error))
        .find((classification) => classification !== null);
      if (networkError) ports.networkUnavailable(networkError, "CI monitor");
      else if (snapshot.workspaceHealth.state !== "unavailable") ports.networkCleared(ports.now());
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
