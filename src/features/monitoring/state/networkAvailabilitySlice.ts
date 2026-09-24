import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { NetworkFailureClassification } from "../domain/networkAvailability";

interface NetworkOutage {
  dependency: NetworkFailureClassification["dependency"];
  kind: NetworkFailureClassification["kind"];
  sourceAction: string;
  lastFailureSummary: string;
  lastFailedAt: number;
  recoveryHint: string;
}

interface NetworkRecoveryCheckState {
  inFlight: boolean;
  lastCheckedAt: number | null;
  lastError: string | null;
}

interface NetworkAvailabilityState {
  outage: NetworkOutage | null;
  recovery: NetworkRecoveryCheckState;
}

const initialState: NetworkAvailabilityState = {
  outage: null,
  recovery: {
    inFlight: false,
    lastCheckedAt: null,
    lastError: null,
  },
};

export const networkAvailabilitySlice = createSlice({
  name: "networkAvailability",
  initialState,
  reducers: {
    networkUnavailableDetected(
      state,
      action: PayloadAction<{
        classification: NetworkFailureClassification;
        sourceAction: string;
        failedAt?: number;
      }>,
    ) {
      const failedAt = action.payload.failedAt ?? Date.now();
      state.outage = {
        dependency: action.payload.classification.dependency,
        kind: action.payload.classification.kind,
        sourceAction: action.payload.sourceAction,
        lastFailureSummary: action.payload.classification.summary,
        lastFailedAt: failedAt,
        recoveryHint:
          "Pivan will retry covered Git/GitHub checks and clear this indicator after connectivity returns.",
      };
      state.recovery.lastError = null;
    },
    networkAvailabilityCleared(state, action: PayloadAction<{ checkedAt?: number } | undefined>) {
      state.outage = null;
      state.recovery.inFlight = false;
      state.recovery.lastCheckedAt = action.payload?.checkedAt ?? Date.now();
      state.recovery.lastError = null;
    },
    networkRecoveryCheckCancelled(state) {
      state.recovery.inFlight = false;
    },
    networkRecoveryCheckStarted(state) {
      state.recovery.inFlight = true;
      state.recovery.lastError = null;
    },
    networkRecoveryCheckFinished(
      state,
      action: PayloadAction<{ checkedAt?: number; error?: string | null }>,
    ) {
      state.recovery.inFlight = false;
      state.recovery.lastCheckedAt = action.payload.checkedAt ?? Date.now();
      state.recovery.lastError = action.payload.error ?? null;
    },
  },
});

export const {
  networkUnavailableDetected,
  networkAvailabilityCleared,
  networkRecoveryCheckStarted,
  networkRecoveryCheckFinished,
  networkRecoveryCheckCancelled,
} = networkAvailabilitySlice.actions;
