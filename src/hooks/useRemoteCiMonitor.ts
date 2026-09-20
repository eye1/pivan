import { useEffect } from "react";
import {
  ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS,
  createRemoteCiIdleSnapshot,
  remoteCiActiveRequestKey,
} from "../lib/remoteCiMonitorPolicy";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  onRemoteCiMonitorSnapshot,
  startRemoteCiMonitorScheduler,
  stopRemoteCiMonitorScheduler,
} from "../services/remoteCiMonitor";
import {
  remoteCiMonitorIdleDetected,
  remoteCiMonitorSnapshotReceived,
  remoteCiMonitorSweepFinished,
  remoteCiMonitorSweepStarted,
} from "../store/slices/remoteCiMonitorSlice";

export function useRemoteCiMonitor() {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state: RootState) => state.workspace.summary?.root ?? null);
  const activeRequestKey = useAppSelector((state: RootState) =>
    remoteCiActiveRequestKey(state.workspace.summary),
  );

  useEffect(() => {
    if (!workspaceRoot) return;

    if (!activeRequestKey) {
      dispatch(remoteCiMonitorIdleDetected(createRemoteCiIdleSnapshot(workspaceRoot)));
      void stopRemoteCiMonitorScheduler();
      return;
    }

    let cancelled = false;
    let unlisten: (() => void) | null = null;

    dispatch(remoteCiMonitorSweepStarted());
    onRemoteCiMonitorSnapshot((snapshot) => {
      if (cancelled || snapshot.workspaceRoot !== workspaceRoot) return;
      dispatch(remoteCiMonitorSnapshotReceived(snapshot));
    })
      .then((fn) => {
        if (cancelled) {
          fn();
          return;
        }
        unlisten = fn;
        return startRemoteCiMonitorScheduler({
          workspaceRoot,
          intervalMs: ACTIVE_REMOTE_CI_MONITOR_INTERVAL_MS,
        }).catch((error: unknown) => {
          if (cancelled) return;
          const message = error instanceof Error ? error.message : String(error);
          dispatch(
            remoteCiMonitorSweepFinished({
              checkedAt: new Date().toISOString(),
              error: message,
            }),
          );
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof Error ? error.message : String(error);
        dispatch(
          remoteCiMonitorSweepFinished({
            checkedAt: new Date().toISOString(),
            error: message,
          }),
        );
      });

    return () => {
      cancelled = true;
      unlisten?.();
      void stopRemoteCiMonitorScheduler();
    };
  }, [activeRequestKey, dispatch, workspaceRoot]);
}
