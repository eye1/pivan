import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { HarnessGuiEvent, WorkspaceSummary, LiveCockpitTab, TaskSummary } from "../../types";
import type { HarnessEventPlan } from "../../harness/planner";
import {
  agentBusy, agentIdle, agentAwaitingInput,
  fileEditing, fileEdited, taskActivated, sessionEnded,
  liveSessionChanged,
} from "../slices/harnessSlice";
import { taskRemembered, cockpitContentLoaded } from "../slices/sessionsSlice";
import { taskOpened } from "../slices/selectionSlice";
import { tabsRefreshedFromDisk, tabActivated } from "../slices/tabsSlice";
import { LIVE_COCKPIT_TAB_ID } from "../../types";
import { findTaskForPath, joinPath } from "../../parsers";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../../services/workspace";
import { refreshWorkspaceSummary } from "./workspaceThunks";

// ---------------------------------------------------------------------------
// processHarnessEvent — main harness event handler. T056 slimmed from
// 253 LOC / 29 dispatches to ~80 LOC / ≤10 dispatches.
//
// Architecture (A13): one dispatch per logical event.
// Cross-cutting invariants (cockpit lifetime, selection validity) are derived
// by selectors, not maintained imperatively at N dispatch sites.
// ---------------------------------------------------------------------------

export const processHarnessEvent = createAsyncThunk<
  void,
  { event: HarnessGuiEvent; plan: HarnessEventPlan }
>("harness/processEvent", async ({ event, plan }, { dispatch, getState }) => {
  const now = Date.now();

  // Phase 1 — pre-route agent-status actions (at most one per event)
  for (const action of plan.preRouteActions) {
    const sid = action.sessionId;
    if (action.kind === "agent-busy") {
      console.log(`[harness] agent-busy sessionId=${sid} liveSid=${(getState() as RootState).harness.liveTerminalSessionId}`);
      dispatch(agentBusy({ sessionId: sid, now, note: action.note }));
    } else if (action.kind === "agent-idle") {
      console.log(`[harness] agent-idle sessionId=${sid}`);
      dispatch(agentIdle({ sessionId: sid, now }));
    } else if (action.kind === "agent-awaiting-input") dispatch(agentAwaitingInput({ sessionId: sid }));
  }
  if (plan.preRouteActions.length > 0) {
    // T056 — when agent starts in a session, auto-activate the cockpit tab
    // if it just became visible (sessionStatuses now exists).
    const state = getState() as RootState;
    const liveSid = state.harness.liveTerminalSessionId;
    if (liveSid !== null && state.harness.sessionStatuses[liveSid]) {
      dispatch(tabActivated(LIVE_COCKPIT_TAB_ID));
    }
    return;
  }

  const eventSessionId = plan.eventSessionId;

  if (plan.route === "skip") return;

  // ---- session-ended ----
  if (plan.route === "session-ended") {
    const sid = eventSessionId!;
    dispatch(sessionEnded({ sessionId: sid }));
    dispatch(taskRemembered({ sessionId: sid, taskPath: null }));
    // Clear cockpit content for this session
    dispatch(cockpitContentLoaded({
      sessionId: sid,
      checklistPath: null,
      checklistContent: "",
      tracePath: null,
      traceContent: null,
    }));
    // T056 B1 + B2: no tabClosed, no selectionCleared. Both derived.
    return;
  }

  // ---- file-editing ----
  if (plan.route === "file-editing") {
    dispatch(fileEditing({ sessionId: eventSessionId!, path: event.primaryPath }));
    return;
  }

  // ---- file-edited ----
  if (plan.route === "file-edited") {
    const sid = eventSessionId!;
    dispatch(fileEdited({ sessionId: sid, filePaths: event.filePaths, now, diffPayload: event.diffPayload }));
    await dispatch(refreshTouchedFiles(event.filePaths)).unwrap();
    return;
  }

  // ---- live-task-event ----
  const state = getState() as RootState;
  const liveTerminalSessionId = state.harness.liveTerminalSessionId;

  if (event.filePaths.length > 0) {
    await dispatch(refreshTouchedFiles(event.filePaths)).unwrap();
  }

  const isTaskActivated = event.eventType === "task-activated";
  let workspaceSnapshot: WorkspaceSummary | null = state.workspace.summary;

  if (isTaskActivated || !workspaceSnapshot) {
    const result = await dispatch(refreshWorkspaceSummary()).unwrap().catch(() => null);
    workspaceSnapshot = result;
    if (!workspaceSnapshot) return;
  }

  let taskMatch: ReturnType<typeof findTaskForPath> | null = null;
  if (event.taskPath && workspaceSnapshot) {
    taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
    if (!taskMatch) {
      const retry = await dispatch(refreshWorkspaceSummary()).unwrap().catch(() => null);
      workspaceSnapshot = retry;
      if (workspaceSnapshot) taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
    }
  }

  const effectiveLiveSid =
    (isTaskActivated && eventSessionId !== null) ? eventSessionId! : liveTerminalSessionId!;

  if (isTaskActivated && eventSessionId !== null && eventSessionId !== liveTerminalSessionId) {
    dispatch(liveSessionChanged(eventSessionId));
  }

  if (event.taskPath) {
    dispatch(taskRemembered({
      sessionId: effectiveLiveSid,
      taskPath: taskMatch?.task.path ?? event.taskPath,
    }));
  }

  // Sync sidebar selection inline (was syncTaskSelectionForThunk).
  // No selectionCleared — selectors return null when stale (T056 B2).
  if (taskMatch) {
    dispatch(taskOpened({ epicId: taskMatch.epic.id, taskPath: taskMatch.task.path }));
  }

  if (isTaskActivated) {
    dispatch(taskActivated({ sessionId: effectiveLiveSid }));
    await dispatch(loadCockpitContent({ sessionId: effectiveLiveSid })).unwrap().catch(() => {});
    dispatch(tabActivated(LIVE_COCKPIT_TAB_ID));
  } else {
    await dispatch(refreshCockpitContentIfTouched({
      sessionId: effectiveLiveSid,
      filePaths: event.filePaths,
    })).unwrap().catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// syncTaskSelectionForTerminalSession — restore sidebar selection + cockpit
// content when switching terminal tabs. T056 slimmed: no selectionCleared,
// cockpit content loaded into sessionsSlice instead of tabs.byId.
// ---------------------------------------------------------------------------

export const syncTaskSelectionForTerminalSession = createAsyncThunk<
  TaskSummary | null,
  { sessionId: number | null }
>("harness/syncTaskSelection", async ({ sessionId }, { dispatch, getState }) => {
  const state = getState() as RootState;
  if (sessionId === null) return null;

  const rememberedTaskPath = state.sessions.byId[sessionId]?.taskPath ?? null;
  if (!rememberedTaskPath) return null;

  let workspace = state.workspace.summary;
  if (!workspace) {
    const result = await dispatch(refreshWorkspaceSummary()).unwrap().catch(() => null);
    workspace = result;
    if (!workspace) return null;
  }

  const taskMatch = findTaskForPath(workspace, rememberedTaskPath);
  if (!taskMatch || !taskMatch.task.latestVersion) return null;

  dispatch(taskOpened({ epicId: taskMatch.epic.id, taskPath: taskMatch.task.path }));

  await dispatch(loadCockpitContent({ sessionId })).unwrap().catch(() => {});
  dispatch(tabActivated(LIVE_COCKPIT_TAB_ID));

  return taskMatch.task;
});

// ---------------------------------------------------------------------------
// loadCockpitContent — read checklist + trace from disk, store in sessionsSlice.
// The virtual cockpit selector reads from sessionsSlice instead of tabs.byId.
// ---------------------------------------------------------------------------

const loadCockpitContent = createAsyncThunk<
  void,
  { sessionId: number }
>("harness/loadCockpitContent", async ({ sessionId }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const workspace = state.workspace.summary;
  const session = state.sessions.byId[sessionId];
  const taskPath = session?.taskPath;
  if (!taskPath || !workspace) return;

  const task = findTaskForPath(workspace, taskPath)?.task;
  if (!task?.latestVersion) {
    dispatch(cockpitContentLoaded({
      sessionId,
      checklistPath: null,
      checklistContent: "",
      tracePath: null,
      traceContent: null,
    }));
    return;
  }

  const versionPath = joinPath(task.path, task.latestVersion);
  const checklistPath = joinPath(versionPath, "checklist.md");
  const tracePath = joinPath(versionPath, "trace.md");

  const [checklistContent, traceContent] = await Promise.all([
    readWorkspaceFile(checklistPath).catch(() => ""),
    readWorkspaceFile(tracePath).catch(() => null),
  ]);

  dispatch(cockpitContentLoaded({
    sessionId,
    checklistPath,
    checklistContent,
    tracePath,
    traceContent,
  }));
});

// ---------------------------------------------------------------------------
// refreshCockpitContentIfTouched — re-read cockpit files if they're in the
// touched set (checkpoint/files-updated events).
// ---------------------------------------------------------------------------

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

  dispatch(cockpitContentLoaded({
    sessionId,
    checklistPath: session.cockpitChecklistPath,
    checklistContent: checklistContent!,
    tracePath: session.cockpitTracePath,
    traceContent,
  }));
});

// ---------------------------------------------------------------------------
// refreshTouchedFiles — re-read files touched by a harness event from disk.
// T056: cockpit content is now in sessionsSlice, not tabs.byId, so the
// cockpit-specific path below is gone.
// ---------------------------------------------------------------------------

const refreshTouchedFiles = createAsyncThunk<
  void,
  string[]
>("harness/refreshTouchedFiles", async (filePaths, { dispatch, getState }) => {
  const state = getState() as RootState;
  const openTabs = Object.values(state.tabs.byId);
  const touchedSet = new Set(filePaths);
  const touchedOpenTabs = openTabs.filter((tab) => touchedSet.has(tab.path));
  const touchedCockpitTabs = openTabs.filter(
    (tab): tab is LiveCockpitTab =>
      tab.kind === "live-cockpit" &&
      ((tab.cockpitChecklistPath != null && touchedSet.has(tab.cockpitChecklistPath)) ||
        (tab.cockpitTracePath != null && touchedSet.has(tab.cockpitTracePath))),
  );

  const refreshed = await Promise.all(
    touchedOpenTabs.map(async (tab) => {
      if (tab.isImage) return { ...tab, imageUrl: await readWorkspaceAssetDataUrl(tab.path) };
      if (!tab.isReadOnly && tab.isDirty) return tab;
      try {
        const content = await readWorkspaceFile(tab.path);
        return { ...tab, content, savedContent: content, isDirty: false };
      } catch { return tab; }
    }),
  );

  const refreshedCockpits = await Promise.all(
    touchedCockpitTabs.map(async (tab) => {
      try {
        const checklistContent = tab.cockpitChecklistPath
          ? await readWorkspaceFile(tab.cockpitChecklistPath)
          : tab.cockpitChecklistContent ?? "";
        const traceContent = tab.cockpitTracePath ? await readWorkspaceFile(tab.cockpitTracePath).catch(() => null) : null;
        return { ...tab, cockpitChecklistContent: checklistContent, cockpitTraceContent: traceContent };
      } catch { return tab; }
    }),
  );

  if (refreshed.length > 0 || refreshedCockpits.length > 0) {
    dispatch(tabsRefreshedFromDisk([...refreshed, ...refreshedCockpits]));
  }
});
