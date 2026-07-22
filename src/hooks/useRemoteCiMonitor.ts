import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  onRemoteCiMonitorSnapshot,
  startRemoteCiMonitorScheduler,
  stopRemoteCiMonitorScheduler,
} from "../services/remoteCiMonitor";
import {
  remoteCiMonitorSnapshotReceived,
  remoteCiMonitorSweepFinished,
  remoteCiMonitorSweepStarted,
} from "../store/slices/remoteCiMonitorSlice";

const REMOTE_CI_MONITOR_INTERVAL_MS = 5 * 60 * 1000;

export function useRemoteCiMonitor() {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state: RootState) => state.workspace.summary);

  useEffect(() => {
    if (!workspace) return;

    let cancelled = false;
    let unlisten: (() => void) | null = null;

    dispatch(remoteCiMonitorSweepStarted());
    onRemoteCiMonitorSnapshot((snapshot) => {
      dispatch(remoteCiMonitorSnapshotReceived(snapshot));
    })
      .then((fn) => {
        if (cancelled) {
          fn();
          return;
        }
        unlisten = fn;
        return startRemoteCiMonitorScheduler({
          workspaceRoot: workspace.root,
          intervalMs: REMOTE_CI_MONITOR_INTERVAL_MS,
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
  }, [dispatch, workspace]);
}
