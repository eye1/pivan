import { useCallback } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { findTaskForPath, isExternalUrl, resolveMarkdownPath } from "../parsers";
import type { EditRecord, OpenTab, TaskSummary, WorkspaceSummary } from "../types";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../services/workspace";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  tabOpened, tabClosed, tabActivated,
  tabContentLoaded, tabContentSaved,
  gitDiffTabOpened, agentDiffTabOpened, agentDiffTabUpdated,
  tabsRefreshedFromDisk,
} from "../store/slices/tabsSlice";
import {
  selectOpenTabs, selectActiveTab, selectActiveTabId,
  selectIsLiveCockpitOpen,
} from "../store/selectors/tabsSelectors";
import { useAutosave } from "./useAutosave";
import { useCockpitLifecycle } from "./useCockpitLifecycle";
import { useMarkdownModes } from "./useMarkdownModes";
import { useTabFileOpening } from "./useTabFileOpening";

export function useTabs({
  workspace,
  selectedTask,
  refreshWorkspaceSummary,
  setWorkspaceError,
}: {
  workspace: WorkspaceSummary | null;
  selectedTask: TaskSummary | null;
  refreshWorkspaceSummary: () => Promise<WorkspaceSummary | null>;
  setWorkspaceError: React.Dispatch<React.SetStateAction<string | null>>;
}) {
  const dispatch = useAppDispatch();
  const openTabs = useAppSelector(selectOpenTabs);
  const activeTabId = useAppSelector(selectActiveTabId);
  const activeTab = useAppSelector(selectActiveTab);
  const isLiveCockpitOpen = useAppSelector(selectIsLiveCockpitOpen);

  // Sub-hooks (still local state for now — autosave debounce, cockpit lifecycle, file opening)
  const { handleEditorChange } = useAutosave({
    openTabs,
    setOpenTabs: (updater) => {
      // Convert setState pattern: resolve updater, dispatch contentSaved
      const next = typeof updater === "function" ? updater(openTabs) : updater;
      const changed = next.find((t) => {
        const prev = openTabs.find((p) => p.id === t.id);
        return prev && prev.content !== t.content && !t.isDirty;
      });
      if (changed) {
        dispatch(tabContentSaved({ tabId: changed.id, content: changed.content }));
      }
    },
    activeTab,
    setWorkspaceError,
  });

  const { markdownMode, markdownModes, setMarkdownMode } = useMarkdownModes({
    activeTabId,
    activeTab,
  });

  const { isLiveCockpitOpen: _cockpitOpen, openTaskCockpitForTask, openTaskCockpit } = useCockpitLifecycle({
    openTabs,
    setOpenTabs: (updater) => {
      const next = typeof updater === "function" ? updater(openTabs) : updater;
      // Dispatch tabOpened for every tab in next — reducer handles both
      // new tabs and updates to existing tabs (e.g. cockpit retargeting).
      for (const tab of next) {
        dispatch(tabOpened(tab));
      }
      // Handle removals
      for (const tab of openTabs) {
        if (!next.find((t) => t.id === tab.id)) {
          dispatch(tabClosed(tab.id));
        }
      }
    },
    setActiveTabId: (id: string | null) => dispatch(tabActivated(id)),
    selectedTask,
    setWorkspaceError,
  });

  const { openFile, openTaskArtifactForTask } = useTabFileOpening({
    openTabs,
    setOpenTabs: (updater) => {
      const next = typeof updater === "function" ? updater(openTabs) : updater;
      for (const tab of next) {
        dispatch(tabOpened(tab));
      }
    },
    setActiveTabId: (id: string | null) => dispatch(tabActivated(id)),
    setWorkspaceError,
  });

  // --- Tab lifecycle ---

  const closeTab = useCallback((tabId: string) => {
    dispatch(tabClosed(tabId));
  }, [dispatch]);

  const handleMarkdownLinkClick = useCallback(async (tab: OpenTab, href: string | undefined) => {
    if (!href) return;
    if (isExternalUrl(href)) {
      try { await openUrl(href); setWorkspaceError(null); }
      catch (error) { setWorkspaceError(`Failed to open URL ${href}: ${error instanceof Error ? error.message : String(error)}`); }
      return;
    }
    const resolvedPath = resolveMarkdownPath(tab.path, href);
    if (!resolvedPath || resolvedPath.startsWith("#")) return;
    try {
      await openFile(resolvedPath, tab.kind === "project-file" ? "project" : "task-artifact");
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to open link ${href}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }, [openFile, setWorkspaceError]);

  const refreshOpenCleanTabsFromDisk = useCallback(async () => {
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
    if (changedTabs.length === 0) return;
    dispatch(tabsRefreshedFromDisk(changedTabs));
  }, [openTabs, dispatch]);

  const refreshActiveTab = useCallback(async () => {
    if (!activeTab) return;
    if (activeTab.kind === "live-cockpit") {
      const cockpitTask = activeTab.cockpitTaskPath && workspace
        ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null;
      await openTaskCockpitForTask(cockpitTask, true);
      await refreshWorkspaceSummary();
      return;
    }
    if (activeTab.kind === "git-diff") { await refreshWorkspaceSummary(); return; }
    if (activeTab.isMarkdown) {
      try {
        const content = await readWorkspaceFile(activeTab.path);
        dispatch(tabContentLoaded({ tabId: activeTab.id, content }));
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(`Failed to refresh ${activeTab.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }, [activeTab, workspace, openTaskCockpitForTask, refreshWorkspaceSummary, dispatch, setWorkspaceError]);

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
    openTabs, setOpenTabs: (updater: React.SetStateAction<OpenTab[]>) => {
      const next = typeof updater === "function" ? updater(openTabs) : updater;
      for (const tab of next) dispatch(tabOpened(tab));
    },
    activeTabId, setActiveTabId: (id: string | null) => dispatch(tabActivated(id)),
    markdownMode,
    markdownModes,
    setMarkdownMode,
    activeTab, isLiveCockpitOpen,
    openTaskArtifactForTask, openTaskCockpitForTask, openTaskCockpit,
    openFile, closeTab,
    handleMarkdownLinkClick, handleEditorChange,
    refreshOpenCleanTabsFromDisk, refreshActiveTab,
    openGitDiffTab, openAgentDiffTab, updateAgentDiffTab,
  };
}
