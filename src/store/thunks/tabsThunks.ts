import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  readSourceFile,
  writeSourceFile,
  openSourceWithSystemApp,
} from "../../services/sourceBrowser";
import type { OpenTab, TaskSummary } from "../../types";
import type { RootState } from "../store";

import {
  buildTabId,
  inferLanguage,
  isImagePath,
  isTextPreviewPath,
  joinPath,
} from "../../parsers/index";
import {
  openWorkspacePathInDefaultApp,
  readWorkspaceAssetDataUrl,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "../../services/workspace";
import {
  tabOpened,
  userTabActivated,
  tabContentLoaded,
  tabContentSaved,
  tabsRefreshedFromDisk,
} from "../slices/tabsSlice";
import { fileOpened } from "../slices/recentsSlice";
import { userCockpitShown, userCockpitHidden, workspaceErrorSet } from "../slices/uiPrefsSlice";
import { selectCockpitVisible } from "../selectors/uiPrefsSelectors";
import { selectActiveTab, selectOpenTabs } from "../selectors/tabsSelectors";
import { LIVE_COCKPIT_TAB_ID } from "../../types";
import { formatError } from "../../lib/format";
import { forgetFileSaved, noteFileSaved } from "../recentlySaved";

export const openFileWithSystemApp = createAsyncThunk<
  void,
  { path: string; sourceCheckout?: string }
>("tabs/openFileWithSystemApp", async ({ path, sourceCheckout }, { dispatch }) => {
  try {
    if (sourceCheckout) await openSourceWithSystemApp(sourceCheckout, path);
    else await openWorkspacePathInDefaultApp(path);
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    dispatch(workspaceErrorSet(formatError(error, `open file ${path}`)));
  }
});

export const openFile = createAsyncThunk<
  void,
  { path: string; source: "project" | "task-artifact" | "task-cockpit"; sourceCheckout?: string }
>("tabs/openFile", async ({ path, source, sourceCheckout }, { dispatch, getState }) => {
  const state = getState() as RootState;
  const openTabs = state.tabs.byId;
  // Recents reuse project routing, but only catalog-known checkout paths gain Sources capability.
  if (source === "project" && !sourceCheckout) {
    sourceCheckout = state.sourceBrowser?.catalog.find((c) => path.startsWith(`${c.path}/`))?.path;
  }

  const isImage = isImagePath(path);
  const isTextLike = isTextPreviewPath(path);

  if (!isImage && !isTextLike) {
    await dispatch(openFileWithSystemApp({ path, sourceCheckout }));
    return;
  }

  const tabId = buildTabId(path, source);
  const existingTab = openTabs[tabId];
  if (existingTab) {
    dispatch(userTabActivated(tabId));
    if (existingTab.sourceCheckout)
      await dispatch(refreshOpenCleanTabsFromDisk({ sourcePath: path }));
    // Revisit bumps to front of recents (T083)
    if (source === "project" || source === "task-artifact") {
      dispatch(fileOpened({ path, source }));
    }
    return;
  }

  try {
    const content = isImage
      ? ""
      : sourceCheckout
        ? await readSourceFile(sourceCheckout, path)
        : await readWorkspaceFile(path);
    const name = path.split("/").pop() ?? path;
    const tab: OpenTab = {
      id: tabId,
      sourceCheckout,
      path,
      name,
      content,
      savedContent: content,
      isDirty: false,
      language: inferLanguage(path),
      isMarkdown: path.toLowerCase().endsWith(".md"),
      isImage,
      imageUrl: isImage
        ? sourceCheckout
          ? await readSourceFile(sourceCheckout, path, true)
          : await readWorkspaceAssetDataUrl(path)
        : null,
      isReadOnly: isImage || source !== "project",
      kind: source === "project" ? "project-file" : "task-artifact",
    };
    dispatch(tabOpened(tab));
    // Record in recents for tabless navigation (T083)
    if (source === "project" || source === "task-artifact") {
      dispatch(fileOpened({ path, source }));
    }
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    dispatch(workspaceErrorSet(formatError(error, `open file ${path}`)));
  }
});

export const openTaskArtifactForTask = createAsyncThunk<
  void,
  { task: TaskSummary; fileName: string; source?: "task-artifact" | "task-cockpit" }
>(
  "tabs/openTaskArtifactForTask",
  async ({ task, fileName, source = "task-artifact" }, { dispatch }) => {
    await dispatch(openFile({ path: joinPath(task.path, fileName), source })).unwrap();
  },
);

export const userOpenCockpit = createAsyncThunk<void, void>(
  "tabs/userOpenCockpit",
  async (_unused, { dispatch }) => {
    dispatch(userCockpitShown());
    dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
  },
);

export const userToggleCockpit = createAsyncThunk<void, void>(
  "tabs/userToggleCockpit",
  async (_unused, { dispatch, getState }) => {
    const state = getState() as RootState;
    const visible = selectCockpitVisible(state);
    const activeTab = selectActiveTab(state);
    const physicalTabs = selectOpenTabs(state).filter((tab) => tab.kind !== "live-cockpit");

    if (!visible || activeTab?.kind !== "live-cockpit") {
      await dispatch(userOpenCockpit()).unwrap();
      return;
    }

    if (physicalTabs.length === 0) {
      await dispatch(userOpenCockpit()).unwrap();
      return;
    }

    dispatch(userCockpitHidden());
    // Restore the tab that was active before the cockpit was opened (T083)
    const prevId = state.tabs.previousActiveTabId;
    dispatch(userTabActivated(prevId));
  },
);

export const saveTabContent = createAsyncThunk<
  void,
  { tabId: string; path: string; content: string }
>("tabs/saveTabContent", async ({ tabId, path, content }, { dispatch, getState }) => {
  const tab = (getState() as RootState).tabs.byId[tabId];
  if (tab && (tab.path !== path || tab.isReadOnly)) return;
  if (!tab?.sourceCheckout) noteFileSaved(path);
  try {
    if (tab?.sourceCheckout) await writeSourceFile(tab.sourceCheckout, path, content);
    else await writeWorkspaceFile(path, content);
    dispatch(tabContentSaved({ tabId, content }));
    dispatch(workspaceErrorSet(null));
  } catch (error) {
    forgetFileSaved(path);
    dispatch(workspaceErrorSet(formatError(error, `save file ${path}`)));
  }
});

const tabRefreshGenerationById = new Map<string, number>();

export const refreshOpenCleanTabsFromDisk = createAsyncThunk<
  void,
  string | { sourcePath: string } | void
>("tabs/refreshOpenCleanTabsFromDisk", async (request, { dispatch, getState }) => {
  const sourceRefresh = typeof request === "object";
  const filterPath = sourceRefresh ? request.sourcePath : request;
  const state = getState() as RootState;
  const allTabs = Object.values(state.tabs.byId);
  const openTabs = filterPath ? allTabs.filter((t) => t.path === filterPath) : allTabs;

  const refreshableTabs = openTabs.filter((tab) => {
    if (tab.sourceCheckout && !sourceRefresh) return false;
    if (tab.kind === "git-diff" || tab.kind === "live-cockpit" || tab.kind === "agent-diff")
      return false;
    if (!tab.isReadOnly && tab.isDirty) return false;
    return tab.isImage || tab.kind === "project-file" || tab.kind === "task-artifact";
  });

  if (refreshableTabs.length === 0) return;

  const refreshRequests = refreshableTabs.map((tab) => {
    const generation = (tabRefreshGenerationById.get(tab.id) ?? 0) + 1;
    tabRefreshGenerationById.set(tab.id, generation);
    return { tab, generation };
  });

  const refreshed = await Promise.all(
    refreshRequests.map(async ({ tab, generation }) => {
      try {
        const update = tab.isImage
          ? await (
              tab.sourceCheckout
                ? readSourceFile(tab.sourceCheckout, tab.path, true)
                : readWorkspaceAssetDataUrl(tab.path)
            ).then((imageUrl) => (imageUrl !== tab.imageUrl ? { ...tab, imageUrl } : null))
          : await (
              tab.sourceCheckout
                ? readSourceFile(tab.sourceCheckout, tab.path)
                : readWorkspaceFile(tab.path)
            ).then((content) =>
              content !== tab.savedContent || content !== tab.content
                ? { ...tab, content, savedContent: content, isDirty: false }
                : null,
            );
        const currentTab = (getState() as RootState).tabs.byId[tab.id];
        if (
          tabRefreshGenerationById.get(tab.id) !== generation ||
          !currentTab ||
          currentTab.path !== tab.path ||
          currentTab.savedContent !== tab.savedContent ||
          (!currentTab.isReadOnly && currentTab.isDirty)
        ) {
          return null;
        }
        return update;
      } catch {
        return null;
      }
    }),
  );

  const changedTabs = refreshed.filter((t): t is OpenTab => t !== null);
  if (changedTabs.length > 0) {
    dispatch(tabsRefreshedFromDisk(changedTabs));
  }
});

export const refreshActiveTab = createAsyncThunk<void, void>(
  "tabs/refreshActiveTab",
  async (_unused, { dispatch, getState }) => {
    const state = getState() as RootState;
    const activeTab = state.tabs.activeTabId ? state.tabs.byId[state.tabs.activeTabId] : undefined;
    if (!activeTab || activeTab.isDirty) return;

    if (activeTab.kind === "live-cockpit" || activeTab.kind === "git-diff") return;

    if (activeTab.sourceCheckout) {
      await dispatch(refreshOpenCleanTabsFromDisk({ sourcePath: activeTab.path }));
      return;
    }

    if (activeTab.isMarkdown) {
      try {
        const content = await readWorkspaceFile(activeTab.path);
        dispatch(tabContentLoaded({ tabId: activeTab.id, content }));
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `refresh ${activeTab.path}`)));
      }
    }
  },
);
