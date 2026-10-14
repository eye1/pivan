import { useEffect } from "react";
import { remoteCiActiveRequestKey } from "../domain/remoteCiMonitorPolicy";
import { observeRemoteMonitor } from "../application/remoteMonitor";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  onRemoteCiMonitorSnapshot,
  startRemoteCiMonitorScheduler,
  stopRemoteCiMonitorScheduler,
} from "../../../services/remoteCiMonitor";
import {
  remoteCiMonitorIdleDetected,
  remoteCiMonitorSnapshotReceived,
  remoteCiMonitorSweepFinished,
  remoteCiMonitorSweepStarted,
} from "../state/remoteCiMonitorSlice";

export function useRemoteCiMonitor(enabled = true) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root ?? null);
  const activeRequestKey = useAppSelector((state) =>
    remoteCiActiveRequestKey(state.workspace.summary),
  );
  useEffect(() => {
    if (!enabled || !workspaceRoot) return;
    return observeRemoteMonitor(workspaceRoot, activeRequestKey, {
      subscribe: onRemoteCiMonitorSnapshot,
      start: startRemoteCiMonitorScheduler,
      stop: stopRemoteCiMonitorScheduler,
      checkedAt: () => new Date().toISOString(),
      idleDetected: (snapshot) => {
        dispatch(remoteCiMonitorIdleDetected(snapshot));
      },
      sweepStarted: () => {
        dispatch(remoteCiMonitorSweepStarted());
      },
      snapshotReceived: (snapshot) => {
        dispatch(remoteCiMonitorSnapshotReceived(snapshot));
      },
      sweepFailed: (result) => {
        dispatch(remoteCiMonitorSweepFinished(result));
      },
    });
  }, [activeRequestKey, dispatch, enabled, workspaceRoot]);
}
