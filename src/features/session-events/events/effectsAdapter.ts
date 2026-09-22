import type { AppDispatch } from "../../../store/store";
import type { SessionEffects } from "../application/index";
import {
  refreshPiRpcCommands,
  refreshPiRpcSessionSnapshot,
  refreshPiRpcSettings,
  refreshPiRpcState,
  refreshPiRpcStats,
} from "../../../services/piRpcRefresh";
import {
  buildPiRpcDiffRecordId,
  canonicalizeDiffPath,
  diffPayloadIdentity,
} from "../../../lib/diffRecords";
import {
  processGuidedTaskCreationEvidence,
  processPiRpcFileEdited,
  reconcileTaskCreatedReceipts,
} from "../../../store/thunks/harnessThunks";
import { persistGuidedCreatePlanningSessionCost } from "../../../store/thunks/kanbanCostThunks";
import { persistKanbanSchedulerSessionCost } from "../../../store/thunks/kanbanThunks";
import { reconcileTaskReady } from "../../../store/thunks/taskReadyThunks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { gitSyncDiagnosticCleared, gitSyncDiagnosticSet } from "../../../store/slices/gitSlice";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../../../store/slices/networkAvailabilitySlice";
import { flushPendingGitSync, loadAllGitStatus } from "../../../store/thunks/gitThunks";
import { syncWorkspaceOnPiStart } from "../../../services/git";
import { isNativePiGitSyncEnabled } from "../../../lib/nativeGitSync";
import { classifyNetworkFailure } from "../../../lib/networkAvailability";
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
    refreshState: refreshPiRpcState,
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
    reconcileReceipts: (cockpitSessionId, sessionId) =>
      dispatch(
        reconcileTaskCreatedReceipts({ sessionId: cockpitSessionId, rpcSessionId: sessionId }),
      ).unwrap(),
    reconcileReady: (sessionId) =>
      dispatch(reconcileTaskReady({ rpcSessionId: sessionId })).unwrap(),
    receiptUnavailable: (cockpitSessionId) => {
      dispatch(
        notificationPush({
          id: `task-created-unavailable-${cockpitSessionId}`,
          type: "warning",
          message:
            "Task-created channel unavailable after 30 attempts. Reconnect this AI session to retry delivery.",
        }),
      );
    },
    gitEnabled: isNativePiGitSyncEnabled,
    startGitSync: syncWorkspaceOnPiStart,
    flushGitSync: (sessionId) => {
      void dispatch(flushPendingGitSync({ sessionId }));
    },
    gitSucceeded: (message) => {
      dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
      if (message.startsWith("⚠️")) {
        routeGitSyncIssue(message);
      } else {
        dispatch(gitSyncDiagnosticCleared());
      }
      void dispatch(loadAllGitStatus({ background: true }));
    },
    gitFailed: (error) => {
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
