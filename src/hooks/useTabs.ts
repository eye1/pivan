import { useCallback } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { isExternalUrl, resolveMarkdownPath } from "../parsers";
import type { EditRecord, OpenTab, TaskSummary, WorkspaceSummary } from "../types";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  tabClosed, tabActivated,
  gitDiffTabOpened, agentDiffTabOpened, agentDiffTabUpdated,
} from "../store/slices/tabsSlice";
import {
  selectOpenTabs, selectActiveTab, selectActiveTabId,
  selectIsLiveCockpitOpen,
} from "../store/selectors/tabsSelectors";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import {
  openFile,
  openTaskArtifactForTask,
  openTaskCockpit,
  refreshOpenCleanTabsFromDisk,
  refreshActiveTab,
} from "../store/thunks/tabsThunks";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// useTabs — thin facade around Redux tabs state + thunks.
// No setState adapters. Returns selectors and thunk-bound dispatchers.
// ---------------------------------------------------------------------------

// workspace + refreshWorkspaceSummary kept for API compatibility until V2.3
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function useTabs({
  workspace: _workspace,
  selectedTask,
  refreshWorkspaceSummary: _refreshWorkspaceSummary,
  setWorkspaceError: _setWorkspaceError,
}: {
  workspace: WorkspaceSummary | null;
  selectedTask: TaskSummary | null;
  refreshWorkspaceSummary: () => Promise<WorkspaceSummary | null>;
  setWorkspaceError: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const dispatch = useAppDispatch();
  const openTabsList = useAppSelector(selectOpenTabs);
  const activeTabId = useAppSelector(selectActiveTabId);
  const activeTab = useAppSelector(selectActiveTab);
  const isLiveCockpitOpen = useAppSelector(selectIsLiveCockpitOpen);
  const markdownModes = useAppSelector((s: RootState) => s.tabs.markdownModeByTabId);

  // ---- Tab lifecycle ----
  const closeTab = useCallback((tabId: string) => {
    dispatch(tabClosed(tabId));
  }, [dispatch]);

  const handleMarkdownLinkClick = useCallback(async (tab: OpenTab, href: string | undefined) => {
    if (!href) return;
    if (isExternalUrl(href)) {
      try { await openUrl(href); dispatch(workspaceErrorSet(null)); }
      catch (error) { dispatch(workspaceErrorSet(`Failed to open URL ${href}: ${error instanceof Error ? error.message : String(error)}`)); }
      return;
    }
    const resolvedPath = resolveMarkdownPath(tab.path, href);
    if (!resolvedPath || resolvedPath.startsWith("#")) return;
    try {
      await dispatch(openFile({ path: resolvedPath, source: tab.kind === "project-file" ? "project" : "task-artifact" })).unwrap();
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(workspaceErrorSet(`Failed to open link ${href}: ${error instanceof Error ? error.message : String(error)}`));
    }
  }, [dispatch]);

  // ---- Thunk-bound dispatchers (cast through unknown for createAsyncThunk type bridging)
  const openFileThunk = useCallback((path: string, source: "project" | "task-artifact" = "project") =>
    dispatch(openFile({ path, source })), [dispatch]) as unknown as (path: string, source?: "project" | "task-artifact" | "task-cockpit") => Promise<void>;

  const openTaskArtifactThunk = useCallback((task: TaskSummary, fileName: string) =>
    dispatch(openTaskArtifactForTask({ task, fileName })), [dispatch]);

  const openTaskCockpitThunk = useCallback((task: TaskSummary | null, shouldActivate?: boolean) =>
    dispatch(openTaskCockpit({ task, shouldActivate })), [dispatch]) as unknown as (task: TaskSummary | null, shouldActivate?: boolean) => Promise<void>;

  const openTaskCockpitSimple = useCallback(() =>
    dispatch(openTaskCockpit({ task: selectedTask, shouldActivate: true })), [dispatch, selectedTask]);

  const refreshOpenCleanTabsFromDiskThunk = useCallback(() =>
    dispatch(refreshOpenCleanTabsFromDisk()), [dispatch]);

  const refreshActiveTabThunk = useCallback(() =>
    dispatch(refreshActiveTab()), [dispatch]);

  // ---- Diff tabs ----
  const openGitDiffTab = useCallback((path: string) => {
    dispatch(gitDiffTabOpened({ path }));
  }, [dispatch]);

  const openAgentDiffTab = useCallback((path: string, edits: EditRecord[]) => {
    dispatch(agentDiffTabOpened({ path, edits }));
  }, [dispatch]);

  const updateAgentDiffTab = useCallback((tabId: string, patch: Parameters<typeof agentDiffTabUpdated>[0]["patch"]) => {
    dispatch(agentDiffTabUpdated({ tabId, patch }));
  }, [dispatch]);

  return {
    openTabs: openTabsList,
    activeTabId,
    setActiveTabId: (id: string | null) => dispatch(tabActivated(id)),
    activeTab,
    isLiveCockpitOpen,
    markdownModes,
    openFile: openFileThunk,
    openTaskArtifactForTask: openTaskArtifactThunk,
    openTaskCockpitForTask: openTaskCockpitThunk,
    openTaskCockpit: openTaskCockpitSimple,
    closeTab,
    handleMarkdownLinkClick,
    refreshOpenCleanTabsFromDisk: refreshOpenCleanTabsFromDiskThunk,
    refreshActiveTab: refreshActiveTabThunk,
    openGitDiffTab,
    openAgentDiffTab,
    updateAgentDiffTab,
  };
}
