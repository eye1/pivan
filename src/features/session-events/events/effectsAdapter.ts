import type { AppDispatch } from "../../../store/store";
import type { SessionEffects } from "../application/index";
import {
  refreshPiRpcCommands,
  refreshPiRpcSessionSnapshot,
  refreshPiRpcSettings,
  probePiRpcState,
  refreshPiRpcStats,
} from "../../../services/piRpcRefresh";
import {
  buildPiRpcDiffRecordId,
  canonicalizeDiffPath,
  diffPayloadIdentity,
} from "../../../shared/diffRecords";
import {
  processGuidedTaskCreationEvidence,
  processPiRpcFileEdited,
  reconcileTaskCreatedReceipts,
} from "../../../store/thunks/harnessThunks";
import { persistGuidedCreatePlanningSessionCost } from "../../kanban/state/kanbanCostThunks";
import { persistKanbanSchedulerSessionCost } from "../../kanban/state/kanbanThunks";
import { reconcileTaskReady } from "../../kanban/events/taskReadyThunks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { gitSyncDiagnosticCleared, gitSyncDiagnosticSet } from "../../git/state/gitSlice";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../../monitoring/state/networkAvailabilitySlice";
import { flushPendingGitSync, loadAllGitStatus } from "../../git/commands";
import { syncWorkspaceOnPiStart } from "../../../services/git";
import { selectWorkspaceAutoSyncRequest } from "../../../store/selectors/uiPrefsSelectors";
import {
  AUTO_SYNC_SKIPPED,
  type WorkspaceAutoSyncPreference,
} from "../../../shared/workspaceAutoSync";
import { classifyNetworkFailure } from "../../monitoring/domain/networkAvailability";
function isGitIndexLockContention(message: string): boolean {
  const normalized = message.replace(/\\/g, "/").toLowerCase();
  return (
    normalized.includes("unable to create") &&
    normalized.includes(".git/index.lock") &&
    normalized.includes("file exists")
  );
}

export function createSessionEffects(
  dispatch: AppDispatch,
  workspaceRoot?: string | null,
): SessionEffects {
  const admission = () =>
    dispatch((_dispatch, getState) => {
      const request = selectWorkspaceAutoSyncRequest(getState());
      return workspaceRoot == null || request?.workspaceRoot === workspaceRoot ? request : null;
    });
  let startedAdmission: WorkspaceAutoSyncPreference | null = null;
  const routeGitSyncIssue = (message: string) => {
    dispatch(
      gitSyncDiagnosticSet({
        source: "pi-start",
        severity: message.startsWith("⚠️") ? "warning" : "error",
        message,
        retryable: isGitIndexLockContention(message),
        updatedAt: Date.now(),
      }),
    );
  };

  return {
    refreshSnapshot: refreshPiRpcSessionSnapshot,
    refreshStats: refreshPiRpcStats,
    refreshCommands: refreshPiRpcCommands,
    refreshSettings: refreshPiRpcSettings,
    probeState: probePiRpcState,
    canonicalPath: (path) => canonicalizeDiffPath(path, workspaceRoot),
    diffRecordId: (sessionId, toolCallId, path, payload) =>
      buildPiRpcDiffRecordId({
        sessionId,
        toolCallId,
        path: canonicalizeDiffPath(path, workspaceRoot),
        payloadIdentity: payload ? diffPayloadIdentity(payload) : undefined,
      }),
    processPiRpcFileEdited: (payload) => {
      void dispatch(processPiRpcFileEdited(payload));
    },
    processGuidedTaskCreationEvidence: (payload) => {
      void dispatch(processGuidedTaskCreationEvidence(payload));
    },
    persistKanbanSchedulerSessionCost: (payload) => {
      void dispatch(persistKanbanSchedulerSessionCost(payload));
    },
    persistGuidedCreatePlanningSessionCost: (payload) => {
      void dispatch(persistGuidedCreatePlanningSessionCost(payload));
    },
    reconcileReceipts: (cockpitSessionId, sessionId, excluded) =>
      dispatch(
        reconcileTaskCreatedReceipts({
          sessionId: cockpitSessionId,
          rpcSessionId: sessionId,
          excluded,
        }),
      ).unwrap(),
    reconcileReady: (sessionId, excluded) =>
      dispatch(reconcileTaskReady({ rpcSessionId: sessionId, excluded })).unwrap(),
    receiptUnavailable: (cockpitSessionId) => {
      dispatch(
        notificationPush({
          id: `task-created-unavailable-${cockpitSessionId}`,
          type: "warning",
          message:
            "Task publication notification or recovery is unavailable/exhausted. No work was replayed. Inspect the originating task/session, then explicitly reconnect to retry delivery.",
        }),
      );
    },
    gitEnabled: () => !!admission(),
    startGitSync: () => {
      startedAdmission = admission();
      return startedAdmission
        ? syncWorkspaceOnPiStart(startedAdmission)
        : Promise.resolve(AUTO_SYNC_SKIPPED);
    },
    flushGitSync: (sessionId) => {
      void dispatch(flushPendingGitSync({ sessionId }));
    },
    gitSucceeded: (message) => {
      if (!startedAdmission || admission() !== startedAdmission || message === AUTO_SYNC_SKIPPED)
        return;
      dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
      if (message.startsWith("⚠️")) {
        routeGitSyncIssue(message);
      } else {
        dispatch(gitSyncDiagnosticCleared());
      }
      void dispatch(loadAllGitStatus({ background: true }));
    },
    gitFailed: (error) => {
      if (!startedAdmission || admission() !== startedAdmission) return;
      const message = error instanceof Error ? error.message : String(error);
      const networkFailure = classifyNetworkFailure(error);
      if (networkFailure) {
        dispatch(
          networkUnavailableDetected({
            classification: networkFailure,
            sourceAction: "Pi start git sync",
          }),
        );
      } else {
        routeGitSyncIssue(`Pi git sync failed: ${message}`);
      }
      void dispatch(loadAllGitStatus({ background: true }));
    },
  };
}
