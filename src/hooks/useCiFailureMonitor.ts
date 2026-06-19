import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { collectTrackedPrTasks } from "../lib/ciMonitor";
import type { RootState } from "../store/store";
import {
  ciMonitorSnapshotReceived,
  ciMonitorSweepFinished,
  ciMonitorSweepStarted,
} from "../store/slices/ciMonitorSlice";
import {
  onCiMonitorSnapshot,
  startCiMonitorScheduler,
  stopCiMonitorScheduler,
} from "../services/ciMonitor";

const CI_MONITOR_INTERVAL_MS = 5 * 60 * 1000;

export function useCiFailureMonitor() {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state: RootState) => state.workspace.summary);

  useEffect(() => {
    if (!workspace) return;

    let cancelled = false;
    let unlisten: (() => void) | null = null;
    const trackedPrTasks = collectTrackedPrTasks(workspace);

    dispatch(ciMonitorSweepStarted());
    onCiMonitorSnapshot((snapshot) => {
      dispatch(ciMonitorSnapshotReceived(snapshot));
    })
      .then((fn) => {
        if (cancelled) {
          fn();
          return;
        }
        unlisten = fn;
      })
      .catch((error) => {
        if (!cancelled) {
          dispatch(
            ciMonitorSweepFinished({
              checkedAt: new Date().toISOString(),
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      });

    startCiMonitorScheduler({
      workspaceRoot: workspace.root,
      trackedPrTasks,
      intervalMs: CI_MONITOR_INTERVAL_MS,
    }).catch((error) => {
      if (!cancelled) {
        dispatch(
          ciMonitorSweepFinished({
            checkedAt: new Date().toISOString(),
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    });

    return () => {
      cancelled = true;
      unlisten?.();
      void stopCiMonitorScheduler();
    };
  }, [dispatch, workspace]);
}
