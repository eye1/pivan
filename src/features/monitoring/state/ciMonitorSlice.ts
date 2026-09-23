import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type {
  CiMonitorRecord,
  CiMonitorSnapshot,
  WorkspaceCiMonitorRecord,
} from "../../../shared/monitoring";

interface CiMonitorSliceState {
  recordsByTaskPath: Record<string, CiMonitorRecord>;
  workspaceHealth: WorkspaceCiMonitorRecord | null;
  inFlight: boolean;
  lastSweepAt: string | null;
  lastError: string | null;
}

const initialState: CiMonitorSliceState = {
  recordsByTaskPath: {},
  workspaceHealth: null,
  inFlight: false,
  lastSweepAt: null,
  lastError: null,
};

function localHarnessSnapshotUnavailable(
  previous: WorkspaceCiMonitorRecord,
  checkedAt: string,
  error: string | null,
): WorkspaceCiMonitorRecord {
  const isError = Boolean(error);
  return {
    source: "local-harness",
    repository: previous.repository,
    branch: previous.branch || "selected workspace",
    state: isError ? "unavailable" : "unknown",
    summary: isError
      ? "Local harness check status unavailable after monitor sweep failed before a fresh snapshot"
      : "Local harness check status unknown after monitor sweep completed without a fresh snapshot",
    checkedAt,
    runId: null,
    runName: previous.runName ?? "Local harness checks",
    runUrl: null,
    headSha: null,
    failingChecks: [],
    pendingChecks: [],
    error,
  };
}

export const ciMonitorSlice = createSlice({
  name: "ciMonitor",
  initialState,
  reducers: {
    ciMonitorSweepStarted(state) {
      state.inFlight = true;
      state.lastError = null;
    },
    ciMonitorSweepFinished(
      state,
      action: PayloadAction<{ checkedAt: string; error?: string | null }>,
    ) {
      state.inFlight = false;
      state.lastSweepAt = action.payload.checkedAt;
      state.lastError = action.payload.error ?? null;
      if (state.workspaceHealth?.source === "local-harness") {
        state.workspaceHealth = localHarnessSnapshotUnavailable(
          state.workspaceHealth,
          action.payload.checkedAt,
          state.lastError,
        );
      }
    },
    ciMonitorSnapshotReceived(state, action: PayloadAction<CiMonitorSnapshot>) {
      state.inFlight = false;
      state.lastSweepAt = action.payload.checkedAt;
      state.lastError = null;
      state.recordsByTaskPath = Object.fromEntries(
        action.payload.prRecords.map((record) => [record.taskPath, record]),
      );
      state.workspaceHealth = action.payload.workspaceHealth;
    },
  },
});

export const { ciMonitorSweepStarted, ciMonitorSweepFinished, ciMonitorSnapshotReceived } =
  ciMonitorSlice.actions;
