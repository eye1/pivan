import { createAsyncThunk } from "@reduxjs/toolkit";
import { observeJob } from "../../../lib/schedulerObservations";
import { syncWorkspaceOnPiStart } from "../../../services/git";
import { selectWorkspaceAutoSyncRequest } from "../../../store/selectors/uiPrefsSelectors";
import { AUTO_SYNC_SKIPPED } from "../../../shared/workspaceAutoSync";
import { classifyNetworkFailure } from "../domain/networkAvailability";
import type { RootState } from "../../../store/store";
import {
  networkAvailabilityCleared,
  networkRecoveryCheckFinished,
  networkRecoveryCheckCancelled,
  networkRecoveryCheckStarted,
  networkUnavailableDetected,
} from "./networkAvailabilitySlice";

export const runNetworkAvailabilityRecoveryCheck = createAsyncThunk<void, void>(
  "networkAvailability/runRecoveryCheck",
  async (_, { dispatch, getState }) => {
    const state = getState() as RootState;
    const request = selectWorkspaceAutoSyncRequest(state);
    if (
      !request ||
      !state.networkAvailability.outage ||
      state.networkAvailability.recovery.inFlight
    )
      return;
    const current = () => selectWorkspaceAutoSyncRequest(getState() as RootState) === request;

    const observer = observeJob("network-recovery", request.workspaceRoot);
    const attempt = observer.start();
    dispatch(networkRecoveryCheckStarted());
    try {
      const result = await syncWorkspaceOnPiStart(request);
      if (!current() || result === AUTO_SYNC_SKIPPED) {
        observer.finish(attempt, "cancelled");
        observer.active(false);
        dispatch(networkRecoveryCheckCancelled());
        return;
      }
      observer.finish(attempt, "success");
      observer.active(false);
      dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
    } catch (error) {
      if (!current()) {
        observer.finish(attempt, "cancelled");
        observer.active(false);
        dispatch(networkRecoveryCheckCancelled());
        return;
      }
      observer.finish(attempt, "failure");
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
