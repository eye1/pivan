import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { RemoteCiMonitorSnapshot } from "../../../shared/monitoring";
import { branchHealth } from "../domain/branchHealth";

interface RemoteCiMonitorSliceState {
  snapshot: RemoteCiMonitorSnapshot | null;
  inFlight: boolean;
  lastSweepAt: string | null;
  lastError: string | null;
}

const initialState: RemoteCiMonitorSliceState = {
  snapshot: null,
  inFlight: false,
  lastSweepAt: null,
  lastError: null,
};

export const remoteCiMonitorSlice = createSlice({
  name: "remoteCiMonitor",
  initialState,
  reducers: {
    remoteCiMonitorSweepStarted(state, action: PayloadAction<string | undefined>) {
      if (action.payload && state.snapshot?.workspaceRoot !== action.payload) state.snapshot = null;
      state.inFlight = true;
      state.lastError = null;
    },
    remoteCiMonitorSweepFinished(
      state,
      action: PayloadAction<{ checkedAt: string; error?: string | null }>,
    ) {
      state.inFlight = false;
      state.lastSweepAt = action.payload.checkedAt;
      state.lastError = action.payload.error ?? null;
    },
    remoteCiMonitorSnapshotReceived(state, action: PayloadAction<RemoteCiMonitorSnapshot>) {
      state.inFlight = false;
      state.lastSweepAt = action.payload.checkedAt;
      const retainKnownFacts =
        state.snapshot?.workspaceRoot === action.payload.workspaceRoot &&
        branchHealth(state.snapshot) &&
        !branchHealth(action.payload);
      state.lastError =
        action.payload.error ??
        (retainKnownFacts
          ? "Protected-branch health observation unavailable or incompatible"
          : null);
      // Keep the original last-known receipt and its checked time, not a forged
      // fresh result. The current sweep error projects every row as unavailable.
      if (!retainKnownFacts) state.snapshot = action.payload;
    },
    remoteCiMonitorIdleDetected(state, action: PayloadAction<RemoteCiMonitorSnapshot>) {
      state.inFlight = false;
      state.lastSweepAt = action.payload.checkedAt;
      state.lastError = null;
      state.snapshot = action.payload;
    },
  },
});

export const {
  remoteCiMonitorIdleDetected,
  remoteCiMonitorSweepStarted,
  remoteCiMonitorSweepFinished,
  remoteCiMonitorSnapshotReceived,
} = remoteCiMonitorSlice.actions;
