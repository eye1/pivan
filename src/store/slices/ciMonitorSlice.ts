import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { CiMonitorRecord } from "../../types";

interface CiMonitorSliceState {
  recordsByTaskPath: Record<string, CiMonitorRecord>;
  inFlight: boolean;
  lastSweepAt: string | null;
}

const initialState: CiMonitorSliceState = {
  recordsByTaskPath: {},
  inFlight: false,
  lastSweepAt: null,
};

export const ciMonitorSlice = createSlice({
  name: "ciMonitor",
  initialState,
  reducers: {
    ciMonitorSweepStarted(state) {
      state.inFlight = true;
    },
    ciMonitorSweepFinished(state, action: PayloadAction<{ checkedAt: string }>) {
      state.inFlight = false;
      state.lastSweepAt = action.payload.checkedAt;
    },
    ciMonitorRecordUpdated(state, action: PayloadAction<CiMonitorRecord>) {
      state.recordsByTaskPath[action.payload.taskPath] = action.payload;
    },
    ciMonitorTaskCleared(state, action: PayloadAction<{ taskPath: string }>) {
      delete state.recordsByTaskPath[action.payload.taskPath];
    },
  },
});

export const {
  ciMonitorSweepStarted,
  ciMonitorSweepFinished,
  ciMonitorRecordUpdated,
  ciMonitorTaskCleared,
} = ciMonitorSlice.actions;
