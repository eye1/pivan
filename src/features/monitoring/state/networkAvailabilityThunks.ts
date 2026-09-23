import { createAsyncThunk } from "@reduxjs/toolkit";
import { syncWorkspaceOnPiStart } from "../../../services/git";
import { classifyNetworkFailure } from "../domain/networkAvailability";
import type { RootState } from "../../../store/store";
import {
  networkAvailabilityCleared,
  networkRecoveryCheckFinished,
  networkRecoveryCheckStarted,
  networkUnavailableDetected,
} from "./networkAvailabilitySlice";

export const runNetworkAvailabilityRecoveryCheck = createAsyncThunk<void, void>(
  "networkAvailability/runRecoveryCheck",
  async (_, { dispatch, getState }) => {
    const state = getState() as RootState;
    if (!state.networkAvailability.outage || state.networkAvailability.recovery.inFlight) return;

    dispatch(networkRecoveryCheckStarted());
    try {
      await syncWorkspaceOnPiStart();
      dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
    } catch (error) {
      const classification = classifyNetworkFailure(error);
      if (classification) {
        dispatch(
          networkUnavailableDetected({
            classification,
            sourceAction: "network recovery check",
          }),
        );
      }
      dispatch(
        networkRecoveryCheckFinished({
          checkedAt: Date.now(),
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
  },
);
