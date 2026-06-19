import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { CiMonitorRecord, CiMonitorSnapshot, WorkspaceCiMonitorRecord } from "../../types";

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
