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
  selectVisibleTabs, selectActiveTab, selectActiveTabId,
  selectIsLiveCockpitOpen,
} from "../store/selectors/tabsSelectors";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { formatError } from "../lib/formatError";
import {
  openFile,
  openTaskArtifactForTask,
  refreshOpenCleanTabsFromDisk,
  refreshActiveTab,
} from "../store/thunks/tabsThunks";
import type { RootState } from "../store/store";

// useTabs — thin facade around Redux tabs state + thunks.
// cockpit). Removed openTaskCockpit / openTaskCockpitForTask — cockpit is
// virtual and loads content via harnessThunks.

export function useTabs(_props: {
  workspace?: WorkspaceSummary | null;
  selectedTask: TaskSummary | null;
  refreshWorkspaceSummary?: () => Promise<WorkspaceSummary | null>;
}) {
  const dispatch = useAppDispatch();
  const openTabsList = useAppSelector(selectVisibleTabs);
  const activeTabId = useAppSelector(selectActiveTabId);
  const activeTab = useAppSelector(selectActiveTab);
  const isLiveCockpitOpen = useAppSelector(selectIsLiveCockpitOpen);
  const markdownModes = useAppSelector((s: RootState) => s.tabs.markdownModeByTabId);

  const closeTab = useCallback((tabId: string) => {
    dispatch(tabClosed(tabId));
  }, [dispatch]);

  const handleMarkdownLinkClick = useCallback(async (tab: OpenTab, href: string | undefined) => {
    if (!href) return;
    if (isExternalUrl(href)) {
      try { await openUrl(href); dispatch(workspaceErrorSet(null)); }
      catch (error) { dispatch(workspaceErrorSet(formatError(error, `open URL ${href}`))); }
      return;
    }
    const resolvedPath = resolveMarkdownPath(tab.path, href);
    if (!resolvedPath || resolvedPath.startsWith("#")) return;
    try {
      await dispatch(openFile({ path: resolvedPath, source: tab.kind === "project-file" ? "project" : "task-artifact" })).unwrap();
      dispatch(workspaceErrorSet(null));
    } catch (error) {
      dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
    }
  }, [dispatch]);

  const openFileThunk = useCallback(
    (path: string, source: "project" | "task-artifact" | "task-cockpit" = "project") =>
      dispatch(openFile({ path, source })).then(() => undefined),
    [dispatch],
  );

  const openTaskArtifactThunk = useCallback((task: TaskSummary, fileName: string) =>
    dispatch(openTaskArtifactForTask({ task, fileName })), [dispatch]);

  const refreshOpenCleanTabsFromDiskThunk = useCallback(() =>
    dispatch(refreshOpenCleanTabsFromDisk()), [dispatch]);

  const refreshActiveTabThunk = useCallback(() =>
    dispatch(refreshActiveTab()), [dispatch]);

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
    closeTab,
    handleMarkdownLinkClick,
    refreshOpenCleanTabsFromDisk: refreshOpenCleanTabsFromDiskThunk,
    refreshActiveTab: refreshActiveTabThunk,
    openGitDiffTab,
    openAgentDiffTab,
    updateAgentDiffTab,
  };
}
