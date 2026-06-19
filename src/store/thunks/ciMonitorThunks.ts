import { createAsyncThunk } from "@reduxjs/toolkit";
import { collectTrackedPrTasks } from "../../lib/ciMonitor";
import { queryPrCiStatus } from "../../services/ciMonitor";
import type { RootState } from "../store";
import {
  ciMonitorRecordUpdated,
  ciMonitorSweepFinished,
  ciMonitorSweepStarted,
  ciMonitorTaskCleared,
} from "../slices/ciMonitorSlice";

export const pollTrackedPrCi = createAsyncThunk<void, void>(
  "ciMonitor/pollTrackedPrCi",
  async (_unused, { dispatch, getState }) => {
    const state = getState() as RootState;
    const tracked = collectTrackedPrTasks(state.workspace.summary);
    const trackedTaskPaths = new Set(tracked.map((item) => item.taskPath));
    for (const taskPath of Object.keys(state.ciMonitor.recordsByTaskPath)) {
      if (!trackedTaskPaths.has(taskPath)) {
        dispatch(ciMonitorTaskCleared({ taskPath }));
      }
    }

    const sweepStartedAt = new Date().toISOString();
    dispatch(ciMonitorSweepStarted());
    try {
      for (const item of tracked) {
        try {
          const status = await queryPrCiStatus(item.prRef, item.repoPath);
          dispatch(
            ciMonitorRecordUpdated({
              taskPath: item.taskPath,
              prRef: item.prRef,
              prUrl: status.prUrl,
              prNumber: status.prNumber,
              headRefName: status.headRefName,
              state: status.state,
              summary: status.summary,
              checkedAt: status.checkedAt,
              failingChecks: status.failingChecks,
              pendingChecks: status.pendingChecks,
              error: null,
            }),
          );
        } catch (error) {
          dispatch(
            ciMonitorRecordUpdated({
              taskPath: item.taskPath,
              prRef: item.prRef,
              prUrl: null,
              prNumber: null,
              headRefName: null,
              state: "unavailable",
              summary: "CI monitor unavailable",
              checkedAt: new Date().toISOString(),
              failingChecks: [],
              pendingChecks: [],
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }
      }
    } finally {
      dispatch(ciMonitorSweepFinished({ checkedAt: sweepStartedAt }));
    }
  },
);
