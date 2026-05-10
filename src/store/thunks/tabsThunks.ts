import { createAsyncThunk } from "@reduxjs/toolkit";
import type { OpenTab, TaskSummary } from "../../types";
import type { RootState } from "../store";

import {
  buildTabId,
  inferLanguage,
  isImagePath,
  isTextPreviewPath,
  joinPath,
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
import { cockpitShown, cockpitHidden } from "../slices/uiPrefsSlice";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";
import { selectCockpitVisible } from "../selectors/uiPrefsSelectors";
import { LIVE_COCKPIT_TAB_ID } from "../../types";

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
// T057 toggleCockpit — single user gesture: open AND focus, or close.
// Collapses the old inline 3-way logic from App.tsx onToggleCockpit into
// one thunk. Cockpit is always virtual (selector-derived); no physical tab.
// ---------------------------------------------------------------------------

export const toggleCockpit = createAsyncThunk<
  void,
  void
>("tabs/toggleCockpit", async (_unused, { dispatch, getState }) => {
  const state = getState() as RootState;
  const visible = selectCockpitVisible(state);
  if (visible) {
    dispatch(cockpitHidden());
    // If cockpit was active tab, fall back to last physical tab (or null)
    const activeId = state.tabs.activeTabId;
    if (activeId === LIVE_COCKPIT_TAB_ID) {
      const fallback = pickFallbackPhysicalTab(state);
      dispatch(tabActivated(fallback));
    }
  } else {
    dispatch(cockpitShown());
    dispatch(tabActivated(LIVE_COCKPIT_TAB_ID)); // open AND focus = single user gesture
  }
});

/** Pick the last physical tab in tabs.order, or null if none exist. */
function pickFallbackPhysicalTab(state: RootState): string | null {
  const order = state.tabs.order;
  // Walk in reverse: last entry whose id is in tabs.byId (excludes virtual cockpit)
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    if (id !== LIVE_COCKPIT_TAB_ID && state.tabs.byId[id]) return id;
  }
  return null;
}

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
    // T057 — cockpit is virtual (derived from sessionsSlice + cockpitVisible).
    // Content refresh is handled by harness event thunks.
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
