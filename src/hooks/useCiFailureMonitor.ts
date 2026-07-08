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
import { classifyNetworkFailure } from "../lib/networkAvailability";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../store/slices/networkAvailabilitySlice";

const CI_MONITOR_INTERVAL_MS = 60 * 1000;

export function useCiFailureMonitor() {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state: RootState) => state.workspace.summary);

  useEffect(() => {
    if (!workspace) return;

    let cancelled = false;
    let unlisten: (() => void) | null = null;
    const trackedPrTasks = collectTrackedPrTasks(workspace);

    const handleSchedulerStartError = (error: unknown) => {
      if (cancelled) return;
      const message = error instanceof Error ? error.message : String(error);
      const networkError = classifyNetworkFailure(error);
      if (networkError) {
        dispatch(
          networkUnavailableDetected({
            classification: networkError,
            sourceAction: "CI monitor scheduler",
          }),
        );
      }
      dispatch(
        ciMonitorSweepFinished({
          checkedAt: new Date().toISOString(),
          error: message,
        }),
      );
    };

    dispatch(ciMonitorSweepStarted());
    onCiMonitorSnapshot((snapshot) => {
      dispatch(ciMonitorSnapshotReceived(snapshot));
      const networkError = [
        ...(snapshot.workspaceHealth.source === "harness-control"
          ? [snapshot.workspaceHealth.error]
          : []),
        ...snapshot.prRecords.map((record) => record.error),
      ]
        .filter((error): error is string => Boolean(error))
        .map((error) => classifyNetworkFailure(error))
        .find((classification) => classification !== null);
      if (networkError) {
        dispatch(
          networkUnavailableDetected({
            classification: networkError,
            sourceAction: "CI monitor",
          }),
        );
      } else if (snapshot.workspaceHealth.state !== "unavailable") {
        dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
      }
    })
      .then((fn) => {
        if (cancelled) {
          fn();
          return;
        }
        unlisten = fn;
        return startCiMonitorScheduler({
          workspaceRoot: workspace.root,
          trackedPrTasks,
          intervalMs: CI_MONITOR_INTERVAL_MS,
        }).catch(handleSchedulerStartError);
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

    return () => {
      cancelled = true;
      unlisten?.();
      void stopCiMonitorScheduler();
    };
  }, [dispatch, workspace]);
}
