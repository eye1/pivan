import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { HarnessGuiEvent, WorkspaceSummary } from "../../types";
import type { HarnessEventPlan } from "../../harness/planner";
import {
  agentBusy,
  agentIdle,
  agentAwaitingInput,
  fileEditing,
  fileEdited,
  taskActivated,
  harnessSessionEnded,
} from "../slices/harnessSlice";
import { taskRemembered, cockpitContentLoaded } from "../slices/sessionsSlice";
import { notificationPush } from "../slices/uiPrefsSlice";
import { toggleCockpit } from "./tabsThunks";
import { findTaskForPath, joinPath } from "../../parsers";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../../services/workspace";
import { tabsRefreshedFromDisk } from "../slices/tabsSlice";
import { refreshWorkspaceSummary } from "./workspaceThunks";

// ---------------------------------------------------------------------------
// Private route handlers — dispatched by processHarnessEvent
// ---------------------------------------------------------------------------

const processSessionEnded = createAsyncThunk<void, number>(
  "harness/processSessionEnded",
  async (sessionId, { dispatch }) => {
    dispatch(harnessSessionEnded({ sessionId }));
    dispatch(taskRemembered({ sessionId, taskPath: null }));
  },
);

const processFileEditing = createAsyncThunk<void, { sessionId: number; path: string | null }>(
  "harness/processFileEditing",
  async ({ sessionId, path }, { dispatch }) => {
    dispatch(fileEditing({ sessionId, path }));
  },
);

const processFileEdited = createAsyncThunk<
  void,
  { event: HarnessGuiEvent; sessionId: number; now: number }
>("harness/processFileEdited", async ({ event, sessionId, now }, { dispatch }) => {
  dispatch(
    fileEdited({ sessionId, filePaths: event.filePaths, now, diffPayload: event.diffPayload }),
  );
  await dispatch(refreshTouchedFiles(event.filePaths)).unwrap();
});

const processLiveTaskEvent = createAsyncThunk<
  void,
  { event: HarnessGuiEvent; plan: HarnessEventPlan }
>("harness/processLiveTaskEvent", async ({ event, plan }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const liveTerminalSessionId = state.harness.liveTerminalSessionId;

  if (event.filePaths.length > 0) {
    await dispatch(refreshTouchedFiles(event.filePaths)).unwrap();
  }

  const isTaskActivated = event.eventType === "task-activated";
  let workspaceSnapshot: WorkspaceSummary | null = state.workspace.summary;

  if (isTaskActivated || !workspaceSnapshot) {
    const result = await dispatch(refreshWorkspaceSummary())
      .unwrap()
      .catch(() => null);
    workspaceSnapshot = result;
    if (!workspaceSnapshot) return;
  }

  let taskMatch: ReturnType<typeof findTaskForPath> | null = null;
  if (event.taskPath && workspaceSnapshot) {
    taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
  }

  // T084 — use liveTerminalSessionId when available so cockpit content lands in the right bucket.
  // task-activated bypasses the session gating in resolveHarnessEventRoute, so targetSessionId
  // can differ from liveTerminalSessionId. Fall back to plan.eventSessionId when no live session exists.
  const targetSessionId = liveTerminalSessionId ?? plan.eventSessionId;
  if (targetSessionId === null) return;

  if (event.taskPath) {
    dispatch(
      taskRemembered({
        sessionId: targetSessionId,
        taskPath: taskMatch?.task.path ?? event.taskPath,
      }),
    );
  }

  if (isTaskActivated) {
    dispatch(taskActivated({ sessionId: targetSessionId }));
    // T084 — auto-open cockpit on task activation (checked directly, not via useEffect)
    const stateAfter = getState() as RootState;
    if (stateAfter.uiPrefs.autoOpenCockpit && !stateAfter.uiPrefs.cockpitVisible) {
      dispatch(toggleCockpit());
    }
    await dispatch(loadCockpitContent({ sessionId: targetSessionId }))
      .unwrap()
      .catch(() => {});
  } else {
    await dispatch(
      refreshCockpitContentIfTouched({
        sessionId: targetSessionId,
        filePaths: event.filePaths,
      }),
    )
      .unwrap()
      .catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// Main thunk — dispatches to the correct route handler
// ---------------------------------------------------------------------------

export const processPiRpcFileEdited = createAsyncThunk<
  void,
  { sessionId: number; filePath: string; diffPayload: NonNullable<HarnessGuiEvent["diffPayload"]> }
>("harness/processPiRpcFileEdited", async ({ sessionId, filePath, diffPayload }, { dispatch }) => {
  const now = Date.now();
  dispatch(fileEdited({ sessionId, filePaths: [filePath], now, diffPayload }));
  await dispatch(refreshTouchedFiles([filePath])).unwrap();
});

export const refreshLiveCockpitContentForTouchedFiles = createAsyncThunk<void, string[]>(
  "harness/refreshLiveCockpitContentForTouchedFiles",
  async (filePaths, { dispatch, getState }) => {
    const state = getState() as RootState;
    const sessionId = state.harness.liveTerminalSessionId;
    if (sessionId === null) return;
    await dispatch(refreshCockpitContentIfTouched({ sessionId, filePaths })).unwrap();
  },
);

export const processHarnessEvent = createAsyncThunk<
  void,
  { event: HarnessGuiEvent; plan: HarnessEventPlan }
>("harness/processEvent", async ({ event, plan }, { dispatch }) => {
  const now = Date.now();

  for (const action of plan.preRouteActions) {
    const sid = action.sessionId;
    if (action.kind === "agent-busy") {
      dispatch(agentBusy({ sessionId: sid, now, note: action.note }));
    } else if (action.kind === "agent-idle") {
      dispatch(agentIdle({ sessionId: sid, now }));
    } else if (action.kind === "agent-awaiting-input")
      dispatch(agentAwaitingInput({ sessionId: sid }));
  }
  if (plan.preRouteActions.length > 0) return;

  if (plan.route === "skip") return;
  if (plan.route === "session-ended")
    return void (await dispatch(processSessionEnded(plan.eventSessionId!)).unwrap());
  if (plan.route === "file-editing")
    return void (await dispatch(
      processFileEditing({ sessionId: plan.eventSessionId!, path: event.primaryPath }),
    ).unwrap());
  if (plan.route === "file-edited")
    return void (await dispatch(
      processFileEdited({ event, sessionId: plan.eventSessionId!, now }),
    ).unwrap());
  if (plan.route === "auto-commit-error")
    return void dispatch(
      notificationPush({
        id: `auto-commit-${Date.now()}`,
        type: "warning",
        message: event.note ?? "Auto-commits are piling up unpushed",
      }),
    );
  if (plan.route === "live-task-event")
    return void (await dispatch(processLiveTaskEvent({ event, plan })).unwrap());
});

const loadCockpitContent = createAsyncThunk<void, { sessionId: number }>(
  "harness/loadCockpitContent",
  async ({ sessionId }, { dispatch, getState }) => {
    const state = getState() as RootState;
    const workspace = state.workspace.summary;
    const session = state.sessions.byId[sessionId];
    const taskPath = session?.taskPath;
    if (!taskPath || !workspace) return;

    const task = findTaskForPath(workspace, taskPath)?.task;
    if (!task?.latestVersion) {
      dispatch(
        cockpitContentLoaded({
          sessionId,
          checklistPath: null,
          checklistContent: "",
          tracePath: null,
          traceContent: null,
        }),
      );
      return;
    }

    const versionPath = joinPath(task.path, task.latestVersion);
    const checklistPath = joinPath(versionPath, "checklist.md");
    const tracePath = joinPath(versionPath, "trace.md");

    const [checklistContent, traceContent] = await Promise.all([
      readWorkspaceFile(checklistPath).catch(() => ""),
      readWorkspaceFile(tracePath).catch(() => null),
    ]);

    dispatch(
      cockpitContentLoaded({
        sessionId,
        checklistPath,
        checklistContent,
        tracePath,
        traceContent,
      }),
    );
  },
);

const refreshCockpitContentIfTouched = createAsyncThunk<
  void,
  { sessionId: number; filePaths: string[] }
>("harness/refreshCockpitIfTouched", async ({ sessionId, filePaths }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const session = state.sessions.byId[sessionId];
  if (!session) return;

  const touchedSet = new Set(filePaths);
  const checklistHit = session.cockpitChecklistPath && touchedSet.has(session.cockpitChecklistPath);
  const traceHit = session.cockpitTracePath && touchedSet.has(session.cockpitTracePath);

  if (!checklistHit && !traceHit) return;

  const [checklistContent, traceContent] = await Promise.all([
    checklistHit && session.cockpitChecklistPath
      ? readWorkspaceFile(session.cockpitChecklistPath).catch(() => session.cockpitChecklistContent)
      : Promise.resolve(session.cockpitChecklistContent),
    traceHit && session.cockpitTracePath
      ? readWorkspaceFile(session.cockpitTracePath).catch(() => session.cockpitTraceContent)
      : Promise.resolve(session.cockpitTraceContent),
  ]);

  dispatch(
    cockpitContentLoaded({
      sessionId,
      checklistPath: session.cockpitChecklistPath,
      checklistContent: checklistContent!,
      tracePath: session.cockpitTracePath,
      traceContent,
    }),
  );
});

const refreshTouchedFiles = createAsyncThunk<void, string[]>(
  "harness/refreshTouchedFiles",
  async (filePaths, { dispatch, getState }) => {
    const state = getState() as RootState;
    const openTabs = Object.values(state.tabs.byId);
    const touchedSet = new Set(filePaths);
    const touchedOpenTabs = openTabs.filter((tab) => touchedSet.has(tab.path));

    const refreshed = await Promise.all(
      touchedOpenTabs.map(async (tab) => {
        if (tab.isImage) return { ...tab, imageUrl: await readWorkspaceAssetDataUrl(tab.path) };
        if (!tab.isReadOnly && tab.isDirty) return tab;
        try {
          const content = await readWorkspaceFile(tab.path);
          return { ...tab, content, savedContent: content, isDirty: false };
        } catch {
          return tab;
        }
      }),
    );

    if (refreshed.length > 0) {
      dispatch(tabsRefreshedFromDisk(refreshed));
    }
  },
);

// ---------------------------------------------------------------------------
// Test-only exports — private API surfaced for per-handler unit tests
// ---------------------------------------------------------------------------

/** @internal */
export const _processSessionEnded = processSessionEnded;
/** @internal */
export const _processFileEditing = processFileEditing;
/** @internal */
export const _processFileEdited = processFileEdited;
/** @internal */
export const _processLiveTaskEvent = processLiveTaskEvent;
