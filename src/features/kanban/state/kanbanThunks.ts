import { sideSessionDisplay, type SideSessionInput } from "../application/runCapabilities";
import { getAboutInfo } from "../../../services/about";
import { kanbanRunCodecs } from "../adapters/runCodecs";
import { kanbanSessionOperations } from "../adapters/sessionOperations";
import { createAsyncThunk } from "@reduxjs/toolkit";
import { kanbanStartClaim } from "../../../services/kanbanStartClaim";
import { taskSuccessorOperation } from "../../../services/taskSuccessor";
import { taskStartOperation, type TaskStartClaim } from "../../../services/taskStart";
import { type TaskSummary } from "../../../types";
import {
  createWorkspaceFile,
  scanCurrentWorkspace,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../../../services/workspace";
import { formatError } from "../../../lib/format";
import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import { errorReason, startFailureMessage } from "../domain/startFailure";
import {
  applyDefaultPiModelPreference,
  formatPiModelLabel,
} from "../../session-launch/adapters/defaultModel";
import {
  applyDefaultPiThinkingLevelPreference,
  applyPiThinkingLevelForActiveModel,
} from "../../session-launch/adapters/defaultThinking";
import { createSchedulerRunId, deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import { selectActivePiRpcCockpitSessionIds } from "../../../store/selectors/harnessSelectors";
import { selectKanbanSessionPaths } from "./kanbanSessionSelectors";
import {
  piRpcBuildKanbanSessionPath,
  piRpcCloseSession,
  piRpcLoadSessionActivity,
  piRpcResolveSessionPath,
  piRpcSendInput,
  piRpcStartSession,
} from "../../../services/piRpc";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../../../store/slices/harnessSlice";
import {
  initialPromptSent,
  sessionConnected,
  sessionConnecting,
  sessionRemoved,
  turnRunning,
  userInputSent,
} from "../../session-interaction/state/piRpcSlice";
import {
  captureSessionLaunchFocus,
  userSessionCockpitActivated,
} from "../../editor/state/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
  workspaceErrorSet,
} from "../../../store/slices/uiPrefsSlice";
import {
  processTaskActivatedForLivePiRpcSession,
  refreshCockpitContentForTouchedFiles,
} from "../../../store/thunks/harnessThunks";
import { publishResumedSessionHistory } from "../../../store/thunks/piResumeSessionThunks";
import { refreshWorkspaceSummary } from "../../workspace";
import type { RootState } from "../../../store/store";

function formatTimestamp(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

function kanbanPiSessionContext(
  task: Pick<TaskSummary, "path" | "id" | "slug">,
  runId: string | null,
) {
  const epicFolder = task.path.match(/\/epics\/([^/]+)\//)?.[1] ?? null;
  const epicId = epicFolder?.match(/^(E\d+)/)?.[1] ?? null;
  return {
    runId,
    epicId,
    taskId: task.id,
    taskSlug: task.slug,
    taskPath: task.path,
  };
}

import type { AppDispatch } from "../../../store/store";
import { restorePiResumePreferences } from "../../session-interaction/adapters/resumePreferences";
import type { KanbanRunCapabilities, KanbanStartRequest } from "../application/runCapabilities";
import { createKanbanRunWorkflows } from "../application/runWorkflows";
import { backgroundTaskJobActions } from "./backgroundTaskJobsSlice";
function createRunCapabilities(
  dispatch: AppDispatch,
  getState: () => RootState,
  canLand: () => boolean,
): KanbanRunCapabilities {
  return {
    files: {
      read: readWorkspaceFile,
      write: writeWorkspaceFile,
      create: createWorkspaceFile,
      scan: scanCurrentWorkspace,
    },
    admission: {
      claim: kanbanStartClaim,
      successor: taskSuccessorOperation,
      start: taskStartOperation,
    },
    sessions: {
      buildPath: piRpcBuildKanbanSessionPath,
      resolvePath: piRpcResolveSessionPath,
      loadActivity: piRpcLoadSessionActivity,
      input: piRpcSendInput,
      close: async (id) => {
        await piRpcCloseSession(id);
        dispatch(sessionRemoved(id));
      },
      ...kanbanSessionOperations,
      start: piRpcStartSession,
    },
    preferences: {
      restoreResume: restorePiResumePreferences,
      defaultModel: () => getState().uiPrefs.aiSessionDefaults.implementation.model,
      defaultThinking: () => getState().uiPrefs.aiSessionDefaults.implementation.thinking,
      modelLabel: formatPiModelLabel,
      applyModel: applyDefaultPiModelPreference,
      applyThinking: applyPiThinkingLevelForActiveModel,
      applyDefaultThinking: applyDefaultPiThinkingLevelPreference,
    },
    codecs: kanbanRunCodecs,
    facts: {
      refreshWorkspace: () => dispatch(refreshWorkspaceSummary()).unwrap(),
      refreshArtifacts: (sessionId, filePaths) =>
        dispatch(refreshCockpitContentForTouchedFiles({ sessionId, filePaths })).unwrap(),
      connecting: (id) => {
        dispatch(sessionConnecting(id));
      },
      registerSession: ({ rpcSessionId, cockpitSessionId, label, task, runId }) => {
        dispatch(sessionConnected(rpcSessionId));
        dispatch(
          piRpcSessionRegistered({
            cockpitSessionId,
            rpcSessionId,
            label,
            context: kanbanPiSessionContext(task, runId),
          }),
        );
        if (!canLand()) return false;
        dispatch(userLiveSessionChanged(cockpitSessionId));
        dispatch(sidebarViewChanged("pi-sessions"));
        dispatch(cockpitRailPanelSet("session"));
        dispatch(userCockpitShown());
        dispatch(userSessionCockpitActivated());
        return true;
      },
      registerSideSession: ({ rpcSessionId, cockpitSessionId, label, task, displayType }) => {
        const context = kanbanPiSessionContext(task, null);
        dispatch(sessionConnected(rpcSessionId));
        dispatch(
          piRpcSessionRegistered({
            cockpitSessionId,
            rpcSessionId,
            label,
            context,
            launchIdentity: { role: displayType, epicId: context.epicId },
          }),
        );
      },
      activateTask: (sessionId, taskPath) =>
        dispatch(processTaskActivatedForLivePiRpcSession({ sessionId, taskPath })).unwrap(),
      initialPrompt: (input) => {
        dispatch(initialPromptSent(input));
      },
      running: (id) => {
        dispatch(turnRunning(id));
      },
      history: ({ rpcSessionId, ...history }) => {
        if (!publishResumedSessionHistory({ dispatch, rpcSessionId, history }))
          throw new Error("Obsolete resumed session history identity");
      },
      userInput: (sessionId, text) => {
        dispatch(userInputSent({ sessionId, text }));
      },
      error: (message) => {
        dispatch(workspaceErrorSet(message));
      },
    },
    runtimeVersion: async () => (await getAboutInfo()).version,
    clock: {
      timestamp: formatTimestamp,
      runId: createSchedulerRunId,
      uniqueSuffix: () => crypto.randomUUID().slice(0, 8),
      implementationStartedAt: () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    },
    formatError,
  };
}
export const startKanbanSchedulerDispatcher = createAsyncThunk<
  void,
  KanbanStartRequest & { backgroundRepairJobId?: string }
>(
  "kanban/startSchedulerDispatcher",
  async (
    { backgroundRepairJobId, ...input },
    { dispatch, getState, rejectWithValue, requestId },
  ) => {
    const state = () => getState() as RootState;
    const label = `Starting ${input.task.id}`;
    if (backgroundRepairJobId) {
      dispatch(backgroundTaskJobActions.relabeled({ id: backgroundRepairJobId, label }));
    } else {
      dispatch(
        backgroundTaskJobActions.added({
          id: requestId,
          workspaceRoot:
            state().workspace.summary?.root ??
            input.task.path.replace(/\/epics\/[^/]+\/[^/]+$/, ""),
          kind: "start",
          label,
          startedAt: performance.now(),
        }),
      );
    }
    try {
      const stay = Boolean(
        input.taskStartClaim || input.successorRequestId || input.navigation?.stayInKanban,
      );
      const canLand = stay ? () => false : captureSessionLaunchFocus(dispatch, state);
      await createKanbanRunWorkflows(
        createRunCapabilities(dispatch as AppDispatch, state, canLand),
      ).start(input);
    } catch (error) {
      if (typeof error === "string") return rejectWithValue(error);
      throw error;
    } finally {
      if (!backgroundRepairJobId) dispatch(backgroundTaskJobActions.removed(requestId));
    }
  },
);
export const startKanbanSideSession = createAsyncThunk<void, SideSessionInput>(
  "kanban/startSideSession",
  async (input, { dispatch, getState, requestId }) => {
    const state = () => getState() as RootState;
    dispatch(
      backgroundTaskJobActions.added({
        id: requestId,
        workspaceRoot: state().workspace.summary?.root ?? "",
        kind: "start",
        label: `Starting ${sideSessionDisplay[input.action].label.toLowerCase()} session for ${input.task.id}`,
        startedAt: performance.now(),
      }),
    );
    try {
      await createKanbanRunWorkflows(
        createRunCapabilities(dispatch as AppDispatch, state, () => false),
      ).sideSession(input);
    } finally {
      dispatch(backgroundTaskJobActions.removed(requestId));
    }
  },
);
export const resumeKanbanSchedulerDispatcher = createAsyncThunk<
  void,
  { task: TaskSummary; restore?: { sendContinue: boolean }; taskStartClaim?: TaskStartClaim },
  { rejectValue: string }
>("kanban/resumeSchedulerDispatcher", async (input, { dispatch, getState, rejectWithValue }) => {
  let launched = false;
  try {
    const workspace = await scanCurrentWorkspace([input.task.path]);
    const task = workspace?.epics
      .flatMap((epic) => epic.tasks)
      .find((task) => task.path === input.task.path);
    if (!task) throw new Error("Task is no longer available to resume.");
    const assertResumable = () => {
      const state = getState() as RootState;
      if (
        !deriveKanbanSessionTraceability(
          task,
          selectActivePiRpcCockpitSessionIds(state),
          {
            localSessionPath: "candidate",
          },
          state.harness.piRpcSessionIdByCockpitId,
          selectKanbanSessionPaths(state),
        ).resumeAvailable
      ) {
        throw new Error(
          "Task is finalized, cancelled, already live, or has no recorded session to resume.",
        );
      }
    };
    assertResumable();
    const capabilities = createRunCapabilities(
      dispatch as AppDispatch,
      () => getState() as RootState,
      () => !input.restore,
    );
    const start = capabilities.sessions.start;
    capabilities.sessions.start = async (...args) => {
      assertResumable();
      launched = true;
      try {
        return await start(...args);
      } catch (error) {
        if (error instanceof PiRpcPreSpawnRejection) launched = false;
        throw error;
      }
    };
    await createKanbanRunWorkflows(capabilities).resume({
      task,
      sendContinue: input.restore?.sendContinue ?? true,
      taskStartClaim: input.taskStartClaim,
    });
  } catch (error) {
    const reason = errorReason(error);
    return rejectWithValue(
      input.taskStartClaim || input.restore
        ? reason
        : startFailureMessage({
            taskPath: input.task.path,
            action: "resume",
            status: launched ? "uncertain" : "skipped",
            reason,
          }),
    );
  }
});
