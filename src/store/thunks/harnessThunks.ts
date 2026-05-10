import { createAsyncThunk } from "@reduxjs/toolkit";
import type { RootState } from "../store";
import type { HarnessGuiEvent, WorkspaceSummary } from "../../types";
import type { HarnessEventPlan } from "../../harness/planner";
import {
  agentBusy, agentIdle, agentAwaitingInput,
  fileEditing, fileEdited, taskActivated, sessionEnded,
} from "../slices/harnessSlice";
import { taskRemembered, cockpitContentLoaded } from "../slices/sessionsSlice";
import { findTaskForPath, joinPath } from "../../parsers";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../../services/workspace";
import { tabsRefreshedFromDisk } from "../slices/tabsSlice";
import { refreshWorkspaceSummary } from "./workspaceThunks";

// ---------------------------------------------------------------------------
// T057 processHarnessEvent — main harness event handler.
//
// Architecture (A13 + A14):
//   A13 — one dispatch per logical event; derivation over orchestration.
//   A14 — harness updates per-session data; user updates UI state.
//         The two layers never cross.
//
// Harness events NEVER dispatch: tabActivated, liveSessionChanged,
// taskOpened, selectionCleared, cockpitShown, cockpitHidden.
// Only per-session data mutations + file refresh.
//
// T057 stripped: pre-route tabActivated, post-task tabActivated,
// cross-session liveSessionChanged, taskOpened sidebar sync.
// Size gate: ≤ 95 LOC, ≤ 14 dispatches.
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
  if (plan.preRouteActions.length > 0) return;

  const eventSessionId = plan.eventSessionId;

  if (plan.route === "skip") return;

  // ---- session-ended ----
  if (plan.route === "session-ended") {
    const sid = eventSessionId!;
    dispatch(sessionEnded({ sessionId: sid }));
    dispatch(taskRemembered({ sessionId: sid, taskPath: null }));
    // T057 — cockpit content clears naturally: taskPath=null → selectors return empty.
    // No explicit cockpitContentLoaded dispatch needed.
    // T056 B1 + B2 + T057: no tabClosed, no selectionCleared.
    // Cockpit visibility is user-driven in uiPrefsSlice — not touched here.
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
  }

  // T057 — harness does NOT change liveTerminalSessionId.
  // Use eventSessionId as target only when task-activated.
  const targetSessionId = (isTaskActivated && eventSessionId !== null)
    ? eventSessionId!
    : liveTerminalSessionId!;

  if (event.taskPath) {
    dispatch(taskRemembered({
      sessionId: targetSessionId,
      taskPath: taskMatch?.task.path ?? event.taskPath,
    }));
  }

  if (isTaskActivated) {
    dispatch(taskActivated({ sessionId: targetSessionId }));
    await dispatch(loadCockpitContent({ sessionId: targetSessionId })).unwrap().catch(() => {});
    // T057 — no tabActivated here. Cockpit visibility is user-driven.
  } else {
    await dispatch(refreshCockpitContentIfTouched({
      sessionId: targetSessionId,
      filePaths: event.filePaths,
    })).unwrap().catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// loadCockpitContent — read checklist + trace from disk, store in sessionsSlice.
// The cockpit selectors derive content from sessionsSlice.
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
// T057: cockpit content is in sessionsSlice only. No cockpit branch here.
// ---------------------------------------------------------------------------

const refreshTouchedFiles = createAsyncThunk<
  void,
  string[]
>("harness/refreshTouchedFiles", async (filePaths, { dispatch, getState }) => {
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
      } catch { return tab; }
    }),
  );

  if (refreshed.length > 0) {
    dispatch(tabsRefreshedFromDisk(refreshed));
  }
});
