import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { collectTrackedPrTasks } from "../domain/ciMonitor";
import { observeLocalMonitor } from "../application/localMonitor";
import {
  ciMonitorSnapshotReceived,
  ciMonitorSweepFinished,
  ciMonitorSweepStarted,
} from "../state/ciMonitorSlice";
import {
  onCiMonitorSnapshot,
  recordLocalCiHistoryError,
  startCiMonitorScheduler,
  stopCiMonitorScheduler,
} from "../../../services/ciMonitor";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../state/networkAvailabilitySlice";

const CI_MONITOR_INTERVAL_MS = 3 * 60 * 1000;

export function useCiFailureMonitor(enabled = true) {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state) => state.workspace.summary);
  useEffect(() => {
    if (!enabled || !workspace) return;
    return observeLocalMonitor(
      {
        workspaceRoot: workspace.root,
        trackedPrTasks: collectTrackedPrTasks(workspace),
        intervalMs: CI_MONITOR_INTERVAL_MS,
      },
      {
        subscribe: onCiMonitorSnapshot,
        start: startCiMonitorScheduler,
        stop: stopCiMonitorScheduler,
        recordHistoryError: recordLocalCiHistoryError,
        now: () => Date.now(),
        checkedAt: () => new Date().toISOString(),
        sweepStarted: () => {
          dispatch(ciMonitorSweepStarted());
        },
        snapshotReceived: (snapshot) => {
          dispatch(ciMonitorSnapshotReceived(snapshot));
        },
        sweepFailed: (result) => {
          dispatch(ciMonitorSweepFinished(result));
        },
        networkUnavailable: (classification, sourceAction) => {
          dispatch(networkUnavailableDetected({ classification, sourceAction }));
        },
        networkCleared: (checkedAt) => {
          dispatch(networkAvailabilityCleared({ checkedAt }));
        },
      },
    );
  }, [dispatch, enabled, workspace]);
}
