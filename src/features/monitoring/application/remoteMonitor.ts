import type {
  RemoteCiMonitorSnapshot,
  StartRemoteCiMonitorSchedulerRequest,
} from "../../../shared/monitoring";
import {
  ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS,
  createRemoteCiIdleSnapshot,
} from "../domain/remoteCiMonitorPolicy";

export type RemoteMonitorCapabilities = {
  subscribe: (receive: (snapshot: RemoteCiMonitorSnapshot) => void) => Promise<() => void>;
  start: (request: StartRemoteCiMonitorSchedulerRequest) => Promise<void>;
  stop: () => Promise<void>;
  checkedAt: () => string;
  idleDetected: (snapshot: RemoteCiMonitorSnapshot) => void;
  sweepStarted: () => void;
  snapshotReceived: (snapshot: RemoteCiMonitorSnapshot) => void;
  sweepFailed: (result: { checkedAt: string; error: string }) => void;
};

/** Workspace CI work owns this lifetime; changing observations must not cancel delivery. */
export function observeRemoteMonitor(
  workspaceRoot: string,
  activeRequestKey: string,
  ports: RemoteMonitorCapabilities,
): (() => void) | undefined {
  if (!activeRequestKey) {
    ports.idleDetected(createRemoteCiIdleSnapshot(workspaceRoot, ports.checkedAt()));
    void ports.stop();
    return;
  }
  let cancelled = false;
  let unlisten: (() => void) | null = null;
  const failed = (error: unknown) => {
    if (cancelled) return;
    ports.sweepFailed({
      checkedAt: ports.checkedAt(),
      error: error instanceof Error ? error.message : String(error),
    });
  };
  ports.sweepStarted();
  ports
    .subscribe((snapshot) => {
      if (cancelled || snapshot.workspaceRoot !== workspaceRoot) return;
      ports.snapshotReceived(snapshot);
    })
    .then((fn) => {
      if (cancelled) {
        fn();
        return;
      }
      unlisten = fn;
      return ports
        .start({ workspaceRoot, intervalMs: ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS })
        .catch(failed);
    })
    .catch(failed);
  return () => {
    cancelled = true;
    unlisten?.();
    void ports.stop();
  };
}
