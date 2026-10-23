import { getWorkspaceGitBackground, subscribeWorkspaceGitBackground } from "../../../services/git";
import type { WorkspaceGitBackgroundSnapshot } from "../../../shared/gitBackground";
import type { AppDispatch, RootState } from "../../../store/store";
import { requestStaleDevProcessCleanup } from "../../../store/staleDevProcessCleanupScheduler";
import { selectWorkspaceAutoSyncRequest } from "../../../store/selectors/uiPrefsSelectors";
import {
  nativeBackgroundReceived,
  gitSyncDiagnosticCleared,
  gitSyncDiagnosticSet,
} from "./gitSlice";
import { loadAllGitStatus } from "./gitThunks";
import { refreshWorkspaceSummary } from "../../workspace";
import { gitFailureFacts, projectBackgroundGitFailure } from "../domain/nativeGitSyncFailurePolicy";
import { harnessCleanupFailure } from "../domain/harnessCleanupDiagnostic";
import { classifyNetworkFailure } from "../../monitoring/domain/networkAvailability";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../../monitoring/state/networkAvailabilitySlice";

function receiveGitBackground(snapshot: WorkspaceGitBackgroundSnapshot) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState();
    const preference = state.uiPrefs.workspaceAutoSync.value;
    const previous = state.git.nativeBackground;
    if (
      snapshot.workspaceRoot !== state.workspace.summary?.root ||
      (snapshot.revision !== preference?.revision &&
        (snapshot.enabled || snapshot.revision !== null)) ||
      (previous &&
        (snapshot.generation < previous.generation || snapshot.sequence <= previous.sequence))
    )
      return;
    dispatch(nativeBackgroundReceived(snapshot));
    if (
      snapshot.enabled &&
      selectWorkspaceAutoSyncRequest(getState()) &&
      snapshot.workspaceRoot &&
      snapshot.refreshOpportunity >
        (previous?.generation === snapshot.generation ? previous.refreshOpportunity : 0)
    ) {
      void requestStaleDevProcessCleanup(dispatch, snapshot.workspaceRoot, {
        reason: "scheduled-refresh",
      });
    }
    const outcome = snapshot.outcome;
    if (
      !outcome ||
      previous?.outcome?.id === outcome.id ||
      !selectWorkspaceAutoSyncRequest(getState()) ||
      !snapshot.enabled
    )
      return;
    const diagnosticIsCurrent =
      !state.git.currentGitSyncDiagnostic ||
      outcome.completedAt >= state.git.currentGitSyncDiagnostic.updatedAt;
    const networkIsCurrent =
      !state.networkAvailability.outage ||
      outcome.completedAt >= state.networkAvailability.outage.lastFailedAt;
    if (outcome.status === "success") {
      if (diagnosticIsCurrent) dispatch(gitSyncDiagnosticCleared());
      if (
        networkIsCurrent &&
        outcome.completedAt >= (state.networkAvailability.recovery.lastCheckedAt ?? 0)
      )
        dispatch(networkAvailabilityCleared({ checkedAt: outcome.completedAt }));
      const warning = outcome.messages.find((message) => message.startsWith("⚠️"));
      if (warning && diagnosticIsCurrent)
        dispatch(
          gitSyncDiagnosticSet({
            source: "harness-cleanup",
            severity: "warning",
            message: warning,
            retryable: false,
            updatedAt: outcome.completedAt,
          }),
        );
      void dispatch(refreshWorkspaceSummary());
    } else if (outcome.status === "error" && outcome.error) {
      const decision = projectBackgroundGitFailure(
        outcome.reason,
        outcome.error,
        outcome.failureCount,
      );
      if (decision.outcome === "diagnostic" && diagnosticIsCurrent)
        dispatch(gitSyncDiagnosticSet({ ...decision.diagnostic, updatedAt: outcome.completedAt }));
      else if (decision.outcome === "fallback") {
        const classification = classifyNetworkFailure(outcome.error);
        if (classification && networkIsCurrent)
          dispatch(
            networkUnavailableDetected({
              classification,
              sourceAction: `harness git cleanup after ${outcome.reason}`,
              failedAt: outcome.completedAt,
            }),
          );
        else if (!classification && diagnosticIsCurrent)
          dispatch(
            gitSyncDiagnosticSet({
              source: "harness-cleanup",
              severity: "error",
              message: harnessCleanupFailure(
                gitFailureFacts(outcome.error).message,
                outcome.reason,
              ),
              operationReferences: gitFailureFacts(outcome.error).operationReferences,
              retryable: false,
              updatedAt: outcome.completedAt,
            }),
          );
      }
    }
    if (outcome.status !== "skipped") void dispatch(loadAllGitStatus({ background: true }));
  };
}

let devConnection: ((connected: boolean) => Promise<void>) | null = null;
/** Test-only listener seam: cannot change native scheduling or Git permission. */
export async function setGitBackgroundProjectionConnected(connected: boolean): Promise<void> {
  if (!import.meta.env.DEV || !devConnection)
    throw new Error("Development Git projection is unavailable");
  await devConnection(connected);
}

/** Subscribe before read. Store admission changes only rehydrate facts; no mutations. */
export async function startGitBackgroundProjection(
  dispatch: AppDispatch,
  getState: () => RootState,
  subscribe: (changed: () => void) => () => void,
): Promise<() => void> {
  let disposed = false;
  let version = 0;
  let connected = false;
  let unlisten: (() => void) | null = null;
  let unsubscribe: (() => void) | null = null;
  const connect = async (next: boolean) => {
    if (disposed || connected === next) return;
    connected = next;
    const captured = ++version;
    unlisten?.();
    unsubscribe?.();
    unlisten = null;
    unsubscribe = null;
    if (!next) return;
    const receive = (snapshot: WorkspaceGitBackgroundSnapshot) => {
      if (!disposed && version === captured) dispatch(receiveGitBackground(snapshot));
    };
    // Existing native/status refresh lifetimes also re-observe facts while Off.
    // Coalesce concurrent reads; no polling, scheduling or mutation permission.
    let reading = false;
    let again = false;
    const hydrate = async () => {
      if (disposed || version !== captured || !connected) return;
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        do {
          again = false;
          receive(await getWorkspaceGitBackground());
        } while (again && !disposed && version === captured);
      } catch (error: unknown) {
        console.error("Native Git snapshot read failed", error);
      } finally {
        reading = false;
      }
    };
    const stop = await subscribeWorkspaceGitBackground((snapshot) => {
      receive(snapshot);
      void hydrate();
    });
    if (disposed || version !== captured) {
      stop();
      return;
    }
    unlisten = stop;
    let identity = "";
    let inventory = getState().git.inventory.statuses;
    let inventoryPhase = getState().git.inventory.phase;
    const changed = () => {
      const state = getState();
      const key = JSON.stringify([
        state.workspace.summary?.root,
        state.uiPrefs.workspaceAutoSync.value?.revision,
      ]);
      const nextInventory = state.git.inventory.statuses;
      const refreshed = inventoryPhase === "loading" && state.git.inventory.phase === "ready";
      inventoryPhase = state.git.inventory.phase;
      if (key === identity && inventory === nextInventory && !refreshed) return;
      identity = key;
      inventory = nextInventory;
      void hydrate();
    };
    unsubscribe = subscribe(changed);
    changed();
  };
  await connect(true);
  if (import.meta.env.DEV) devConnection = connect;
  return () => {
    if (disposed) return;
    disposed = true;
    version++;
    unsubscribe?.();
    unlisten?.();
    if (devConnection === connect) devConnection = null;
  };
}
