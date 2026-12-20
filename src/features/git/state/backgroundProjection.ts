import { getWorkspaceGitBackground, subscribeWorkspaceGitBackground } from "../../../services/git";
import type { WorkspaceGitBackgroundSnapshot } from "../../../shared/gitBackground";
import type { AppDispatch, RootState } from "../../../store/store";
import { requestStaleDevProcessCleanup } from "../../../store/staleDevProcessCleanupScheduler";
import { isNativePiGitSyncEnabled } from "../nativeSync";
import {
  nativeBackgroundReceived,
  gitSyncDiagnosticCleared,
  gitSyncDiagnosticSet,
} from "./gitSlice";
import { loadAllGitStatus } from "./gitThunks";
import { refreshWorkspaceSummary } from "../../workspace";
import { gitFailureFacts, projectBackgroundGitFailure } from "../domain/nativeGitSyncFailurePolicy";
import { harnessCleanupFailure } from "../domain/harnessCleanupDiagnostic";

function receiveGitBackground(snapshot: WorkspaceGitBackgroundSnapshot) {
  return (dispatch: AppDispatch, getState: () => RootState) => {
    const state = getState();
    const previous = state.git.nativeBackground;
    const root = state.workspace.summary?.root ?? null;
    if (
      snapshot.workspaceRoot !== root ||
      (previous &&
        (snapshot.generation < previous.generation || snapshot.sequence <= previous.sequence))
    )
      return;
    dispatch(nativeBackgroundReceived(snapshot));
    if (!snapshot.enabled || !root || !isNativePiGitSyncEnabled()) return;
    if (
      snapshot.refreshOpportunity >
      (previous?.generation === snapshot.generation ? previous.refreshOpportunity : 0)
    ) {
      void requestStaleDevProcessCleanup(dispatch, root, { reason: "scheduled-refresh" });
    }
    const outcome = snapshot.outcome;
    if (!outcome || previous?.outcome?.id === outcome.id) return;
    const diagnosticIsCurrent =
      !state.git.currentGitSyncDiagnostic ||
      outcome.completedAt >= state.git.currentGitSyncDiagnostic.updatedAt;
    if (outcome.status === "success") {
      if (diagnosticIsCurrent) dispatch(gitSyncDiagnosticCleared());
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
      else if (decision.outcome === "fallback" && diagnosticIsCurrent) {
        dispatch(
          gitSyncDiagnosticSet({
            source: "harness-cleanup",
            severity: "error",
            message: harnessCleanupFailure(gitFailureFacts(outcome.error).message, outcome.reason),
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
export async function setGitBackgroundProjectionConnected(connected: boolean): Promise<void> {
  if (!import.meta.env.DEV || !devConnection)
    throw new Error("Development Git projection is unavailable");
  await devConnection(connected);
}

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
    let reading = false;
    let again = false;
    let pending: WorkspaceGitBackgroundSnapshot | null = null;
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
          const { workspaceGeneration } = getState().git;
          const snapshot = await getWorkspaceGitBackground();
          const state = getState();
          if (
            state.git.workspaceGeneration !== workspaceGeneration ||
            snapshot.workspaceRoot !== (state.workspace.summary?.root ?? null)
          )
            continue;
          const latest = pending;
          pending = null;
          receive(
            latest &&
              latest.workspaceRoot === snapshot.workspaceRoot &&
              latest.generation >= snapshot.generation &&
              latest.sequence > snapshot.sequence
              ? latest
              : snapshot,
          );
        } while (again && !disposed && version === captured);
      } catch (error: unknown) {
        console.error("Native Git snapshot read failed", error);
      } finally {
        reading = false;
      }
    };
    const stop = await subscribeWorkspaceGitBackground((snapshot) => {
      if (disposed || version !== captured) return;
      const state = getState();
      if (state.git.nativeBackground) receive(snapshot);
      else if (
        snapshot.workspaceRoot === state.workspace.summary?.root &&
        (!pending || snapshot.sequence > pending.sequence)
      )
        pending = snapshot;
      void hydrate();
    });
    if (disposed || version !== captured) {
      stop();
      return;
    }
    unlisten = stop;
    let generation = getState().git.workspaceGeneration;
    let inventory = getState().git.inventory.statuses;
    let inventoryPhase = getState().git.inventory.phase;
    const changed = () => {
      const state = getState();
      const rootChanged = generation !== state.git.workspaceGeneration;
      const nextInventory = state.git.inventory.statuses;
      const refreshed = inventoryPhase === "loading" && state.git.inventory.phase === "ready";
      inventoryPhase = state.git.inventory.phase;
      if (!rootChanged && inventory === nextInventory && !refreshed) return;
      if (rootChanged) pending = null;
      generation = state.git.workspaceGeneration;
      inventory = nextInventory;
      void hydrate();
    };
    unsubscribe = subscribe(changed);
    void hydrate();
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
