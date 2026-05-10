import { createAsyncThunk } from "@reduxjs/toolkit";
import type { OpenTab, TaskSummary, LiveCockpitTab } from "../../types";
import { LIVE_COCKPIT_TAB_ID } from "../../types";
import type { RootState } from "../store";

import {
  buildTabId,
  inferLanguage,
  isImagePath,
  isTextPreviewPath,
  joinPath,
  findTaskForPath,
} from "../../parsers";
import {
  openWorkspacePathInDefaultApp,
  readWorkspaceAssetDataUrl,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../../services/workspace";
import {
  tabOpened,
  tabActivated,
  tabContentLoaded,
  tabContentSaved,
  tabsRefreshedFromDisk,
} from "../slices/tabsSlice";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";

// ---------------------------------------------------------------------------
// openFile — open a workspace file as a new tab
// ---------------------------------------------------------------------------

export const openFile = createAsyncThunk<
  void,
  { path: string; source: "project" | "task-artifact" | "task-cockpit" }
>("tabs/openFile", async ({ path, source }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const openTabs = state.tabs.byId;

  const isImage = isImagePath(path);
  const isTextLike = isTextPreviewPath(path);

  if (!isImage && !isTextLike) {
    try {
      await openWorkspacePathInDefaultApp(path);
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(workspaceErrorSet(
        `Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
    return;
  }

  const tabId = buildTabId(path, source);
  const existingTab = openTabs[tabId];
  if (existingTab) {
    dispatch(tabActivated(tabId));
    return;
  }

  try {
    const content = isImage ? "" : await readWorkspaceFile(path);
    const name = path.split("/").pop() ?? path;
    const tab: OpenTab = {
      id: tabId,
      path,
      name,
      content,
      savedContent: content,
      isDirty: false,
      language: inferLanguage(path),
      isMarkdown: path.toLowerCase().endsWith(".md"),
      isImage,
      imageUrl: isImage ? await readWorkspaceAssetDataUrl(path) : null,
      isReadOnly: isImage,
      kind: source === "project" ? "project-file" : "task-artifact",
    };
    dispatch(tabOpened(tab));
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    dispatch(workspaceErrorSet(
      `Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`,
    ));
  }
});

// ---------------------------------------------------------------------------
// openTaskArtifactForTask — open a task artifact file (checklist, plan, trace)
// ---------------------------------------------------------------------------

export const openTaskArtifactForTask = createAsyncThunk<
  void,
  { task: TaskSummary; fileName: string; source?: "task-artifact" | "task-cockpit" }
>("tabs/openTaskArtifactForTask", async ({ task, fileName, source = "task-artifact" }, { dispatch }) => {
  if (fileName === "checklist.md") {
    const versionFolder = task.latestVersion;
    if (!versionFolder) return;
    await dispatch(openFile({ path: joinPath(joinPath(task.path, versionFolder), fileName), source })).unwrap();
    return;
  }
  const versionFolder = task.latestVersion;
  if (!versionFolder) return;
  await dispatch(openFile({ path: joinPath(joinPath(task.path, versionFolder), fileName), source })).unwrap();
});

// ---------------------------------------------------------------------------
// openTaskCockpit — open or retarget the live cockpit tab
// ---------------------------------------------------------------------------

export const openTaskCockpit = createAsyncThunk<
  void,
  { task: TaskSummary | null; shouldActivate?: boolean }
>("tabs/openTaskCockpit", async ({ task, shouldActivate = true }, { dispatch }) => {
  const tabId = LIVE_COCKPIT_TAB_ID;

  try {
    const checklistPath = task ? joinPath(task.path, "checklist.md") : null;
    const tracePath = task?.latestVersion
      ? joinPath(joinPath(task.path, task.latestVersion), "trace.md")
      : null;

    const [checklistContent, traceContent] = await Promise.all([
      checklistPath ? readWorkspaceFile(checklistPath).catch(() => "") : Promise.resolve(""),
      tracePath ? readWorkspaceFile(tracePath).catch(() => null) : Promise.resolve(null),
    ]);

    const cockpitTab: LiveCockpitTab = {
      id: tabId,
      path: task?.path ?? tabId,
      name: "Cockpit",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: true,
      kind: "live-cockpit",
      cockpitTaskPath: task?.path ?? undefined,
      cockpitChecklistPath: checklistPath ?? undefined,
      cockpitChecklistContent: checklistContent ?? "",
      cockpitTracePath: tracePath ?? undefined,
      cockpitTraceContent: traceContent,
    };

    dispatch(tabOpened(cockpitTab));
    if (shouldActivate) {
      dispatch(tabActivated(tabId));
    }
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    dispatch(workspaceErrorSet(
      `Failed to open live cockpit: ${error instanceof Error ? error.message : String(error)}`,
    ));
  }
});

// ---------------------------------------------------------------------------
// saveTabContent — write file to disk and update savedContent in store
// ---------------------------------------------------------------------------

export const saveTabContent = createAsyncThunk<
  void,
  { tabId: string; path: string; content: string }
>("tabs/saveTabContent", async ({ tabId, path, content }, { dispatch }) => {
  try {
    await writeWorkspaceFile(path, content);
    dispatch(tabContentSaved({ tabId, content }));
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    dispatch(workspaceErrorSet(
      `Failed to save file ${path}: ${error instanceof Error ? error.message : String(error)}`,
    ));
  }
});

// ---------------------------------------------------------------------------
// refreshOpenCleanTabsFromDisk — re-read clean tabs from disk
// ---------------------------------------------------------------------------

export const refreshOpenCleanTabsFromDisk = createAsyncThunk<
  void,
  void
>("tabs/refreshOpenCleanTabsFromDisk", async (_unused, { dispatch, getState }) => {
  const state = getState() as RootState;
  const openTabs = Object.values(state.tabs.byId);

  const refreshableTabs = openTabs.filter((tab) => {
    if (tab.kind === "git-diff" || tab.kind === "live-cockpit" || tab.kind === "agent-diff") return false;
    if (!tab.isReadOnly && tab.isDirty) return false;
    return tab.isImage || tab.kind === "project-file" || tab.kind === "task-artifact";
  });

  if (refreshableTabs.length === 0) return;

  const refreshed = await Promise.all(refreshableTabs.map(async (tab) => {
    try {
      if (tab.isImage) {
        const imageUrl = await readWorkspaceAssetDataUrl(tab.path);
        return imageUrl !== tab.imageUrl ? { ...tab, imageUrl } : null;
      }
      const content = await readWorkspaceFile(tab.path);
      return content !== tab.savedContent || content !== tab.content
        ? { ...tab, content, savedContent: content, isDirty: false }
        : null;
    } catch { return null; }
  }));

  const changedTabs = refreshed.filter((t): t is OpenTab => t !== null);
  if (changedTabs.length > 0) {
    dispatch(tabsRefreshedFromDisk(changedTabs));
  }
});

// ---------------------------------------------------------------------------
// refreshActiveTab — refresh the currently active tab from disk
// ---------------------------------------------------------------------------

export const refreshActiveTab = createAsyncThunk<
  void,
  void
>("tabs/refreshActiveTab", async (_unused, { dispatch, getState }) => {
  const state = getState() as RootState;
  const activeTab = state.tabs.activeTabId ? state.tabs.byId[state.tabs.activeTabId] : undefined;
  if (!activeTab) return;

  if (activeTab.kind === "live-cockpit") {
    // Re-open cockpit with same task (triggers re-read of checklist/trace)
    const workspaceSummary = state.workspace.summary;
    const cockpitTask = activeTab.cockpitTaskPath && workspaceSummary
      ? findTaskForPath(workspaceSummary, activeTab.cockpitTaskPath)?.task ?? null : null;
    if (cockpitTask) {
      await dispatch(openTaskCockpit({ task: cockpitTask, shouldActivate: true })).unwrap();
    }
    return;
  }

  if (activeTab.kind === "git-diff") {
    return; // git diff refresh handled elsewhere
  }

  if (activeTab.isMarkdown) {
    try {
      const content = await readWorkspaceFile(activeTab.path);
      dispatch(tabContentLoaded({ tabId: activeTab.id, content }));
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(workspaceErrorSet(
        `Failed to refresh ${activeTab.path}: ${error instanceof Error ? error.message : String(error)}`,
      ));
    }
  }
});
