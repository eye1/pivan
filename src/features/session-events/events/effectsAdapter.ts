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
  processGuidedTaskCreationEvidence,
  reconcileTaskCreatedReceipts,
} from "../../../store/thunks/harnessThunks";
import { persistGuidedCreatePlanningSessionCost } from "../../kanban/state/kanbanCostThunks";
import { persistKanbanSchedulerSessionCost } from "../../kanban/state/kanbanThunks";
import { reconcileTaskReady } from "../../kanban/events/taskReadyThunks";
import { notificationPush } from "../../../store/slices/uiPrefsSlice";
import { gitSyncDiagnosticCleared, gitSyncDiagnosticSet } from "../../git/state/gitSlice";
import { flushPendingGitSync, loadAllGitStatus } from "../../git/commands";
import { syncWorkspaceOnPiStart } from "../../../services/git";
import { selectWorkspaceAutoSyncRequest } from "../../../store/selectors/uiPrefsSelectors";
import { createStartGitSync } from "../application/startGitSync";

export function createSessionEffects(
  dispatch: AppDispatch,
  workspaceRoot?: string | null,
): SessionEffects {
  return {
    ...createStartGitSync(
      {
        readRequest: () =>
          dispatch((_dispatch, getState) => selectWorkspaceAutoSyncRequest(getState())),
        readDiagnostic: () =>
          dispatch((_dispatch, getState) => getState().git.currentGitSyncDiagnostic),
        start: syncWorkspaceOnPiStart,
        publishIssue: (issue) => {
          dispatch(gitSyncDiagnosticSet({ source: "pi-start", ...issue, updatedAt: Date.now() }));
        },
        clearDiagnostic: () => {
          dispatch(gitSyncDiagnosticCleared());
        },
        refreshStatus: () => {
          void dispatch(loadAllGitStatus({ background: true }));
        },
      },
      workspaceRoot,
    ),
    contextUsageInvalidated: (sessionId) =>
      dispatch((_dispatch, getState) => getState().piRpc?.sessions[sessionId]?.contextPct === null),
    refreshSnapshot: refreshPiRpcSessionSnapshot,
    refreshStats: refreshPiRpcStats,
    refreshCommands: refreshPiRpcCommands,
    refreshSettings: refreshPiRpcSettings,
    probeState: probePiRpcState,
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
    reconcileReady: (sessionId, excluded, onIdle) =>
      dispatch(reconcileTaskReady({ rpcSessionId: sessionId, excluded, onIdle })).unwrap(),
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
    flushGitSync: (sessionId) => {
      void dispatch(flushPendingGitSync({ sessionId }));
    },
  };
}
