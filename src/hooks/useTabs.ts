import { useMemo, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { buildTabId, findTaskForPath, inferLanguage, isExternalUrl, resolveMarkdownPath } from "../parsers";
import { initialWindowStart } from "../agentDiffWindow";
import { LIVE_COCKPIT_TAB_ID, type AgentDiffTab, type EditRecord, type OpenTab, type TaskSummary, type WorkspaceSummary } from "../types";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../services/workspace";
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
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.id === activeTabId) ?? null,
    [openTabs, activeTabId],
  );

  // Sub-hooks
  const { handleEditorChange } = useAutosave({
    openTabs,
    setOpenTabs,
    activeTab,
    setWorkspaceError,
  });

  const { markdownMode, markdownModes, setMarkdownMode } = useMarkdownModes({
    activeTabId,
    activeTab,
  });

  const { isLiveCockpitOpen, openTaskCockpitForTask, openTaskCockpit } = useCockpitLifecycle({
    openTabs,
    setOpenTabs,
    setActiveTabId,
    selectedTask,
    setWorkspaceError,
  });

  const { openFile, openTaskArtifactForTask } = useTabFileOpening({
    openTabs,
    setOpenTabs,
    setActiveTabId,
    setWorkspaceError,
  });

  // --- Tab lifecycle (remaining orchestration) ---

  function closeTab(tabId: string) {
    setOpenTabs((current) => {
      const nextTabs = current.filter((tab) => tab.id !== tabId);
      if (activeTabId === tabId) setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
      return nextTabs;
    });
    setMarkdownModes((current) => {
      if (!(tabId in current)) return current;
      const next = { ...current };
      delete next[tabId];
      return next;
    });
  }

  async function handleMarkdownLinkClick(tab: OpenTab, href: string | undefined) {
    if (!href) return;
    if (isExternalUrl(href)) {
      try {
        await openUrl(href);
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(
          `Failed to open URL ${href}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return;
    }
    const resolvedPath = resolveMarkdownPath(tab.path, href);
    if (!resolvedPath || resolvedPath.startsWith("#")) return;
    try {
      await openFile(resolvedPath, tab.kind === "project-file" ? "project" : "task-artifact");
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(
        `Failed to open link ${href}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async function refreshOpenCleanTabsFromDisk() {
    const refreshableTabs = openTabs.filter((tab) => {
      if (tab.kind === "git-diff" || tab.kind === "live-cockpit" || tab.kind === "agent-diff")
        return false;
      if (!tab.isReadOnly && tab.isDirty) return false;
      return tab.isImage || tab.kind === "project-file" || tab.kind === "task-artifact";
    });
    if (refreshableTabs.length === 0) return;

    const refreshed = await Promise.all(
      refreshableTabs.map(async (tab) => {
        try {
          if (tab.isImage) {
            const imageUrl = await readWorkspaceAssetDataUrl(tab.path);
            return imageUrl !== tab.imageUrl ? { ...tab, imageUrl } : null;
          }
          const content = await readWorkspaceFile(tab.path);
          return content !== tab.savedContent || content !== tab.content
            ? { ...tab, content, savedContent: content, isDirty: false }
            : null;
        } catch {
          return null;
        }
      }),
    );

    const changedTabs = refreshed.filter((tab): tab is OpenTab => tab !== null);
    if (changedTabs.length === 0) return;

    const refreshedById = new Map(changedTabs.map((tab) => [tab.id, tab]));
    setOpenTabs((current) => current.map((tab) => refreshedById.get(tab.id) ?? tab));
  }

  async function refreshActiveTab() {
    if (!activeTab) return;
    if (activeTab.kind === "live-cockpit") {
      const cockpitTask =
        activeTab.cockpitTaskPath && workspace
          ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null
          : null;
      await openTaskCockpitForTask(cockpitTask, true);
      await refreshWorkspaceSummary();
      return;
    }
    if (activeTab.kind === "git-diff") {
      await refreshWorkspaceSummary();
      return;
    }
    if (activeTab.isMarkdown) {
      try {
        const content = await readWorkspaceFile(activeTab.path);
        setOpenTabs((current) =>
          current.map((tab) =>
            tab.id === activeTab.id ? { ...tab, content, savedContent: content } : tab,
          ),
        );
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(
          `Failed to refresh ${activeTab.path}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  function openGitDiffTab(path: string) {
    const tabId = buildTabId(path, "git-diff");
    const name = `${path.split("/").pop() ?? path} (diff)`;
    const nextTab: OpenTab = {
      id: tabId,
      path,
      name,
      content: "",
      savedContent: "",
      isDirty: false,
      language: inferLanguage(path),
      isMarkdown: false,
      isImage: false,
      imageUrl: null,
      isReadOnly: true,
      kind: "git-diff",
    };
    setOpenTabs((current) => [...current.filter((tab) => tab.id !== tabId), nextTab]);
    setActiveTabId(tabId);
  }

  function openAgentDiffTab(path: string, edits: EditRecord[]) {
    const tabId = `agent-diff:${path}`;
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    const name = `${path.split("/").pop() ?? path} diff`;
    const nextTab: AgentDiffTab = {
      id: tabId,
      path,
      name,
      content: "",
      savedContent: "",
      isDirty: false,
      language: inferLanguage(path),
      isMarkdown: false,
      isImage: false,
      imageUrl: null,
      isReadOnly: true,
      kind: "agent-diff",
      agentDiffEdits: edits,
      agentDiffSelectedIndex: edits.length > 1 ? "total" : 0,
      agentDiffWindowStart: initialWindowStart(edits.length),
    };
    setOpenTabs((current) => [...current.filter((tab) => tab.id !== tabId), nextTab]);
    setActiveTabId(tabId);
    if (existingTab) setWorkspaceError(null);
  }

  function updateAgentDiffTab(
    tabId: string,
    patch: Partial<Pick<AgentDiffTab, "agentDiffSelectedIndex" | "agentDiffWindowStart">>,
  ) {
    setOpenTabs((current) =>
      current.map((t): OpenTab =>
        t.id === tabId && t.kind === "agent-diff" ? { ...t, ...patch } : t,
      ),
    );
  }

  return {
    openTabs,
    setOpenTabs,
    activeTabId,
    setActiveTabId,
    markdownMode,
    markdownModes,
    setMarkdownMode,
    activeTab,
    isLiveCockpitOpen,
    openTaskArtifactForTask,
    openTaskCockpitForTask,
    openTaskCockpit,
    openFile,
    closeTab,
    handleMarkdownLinkClick,
    handleEditorChange,
    refreshOpenCleanTabsFromDisk,
    refreshActiveTab,
    openGitDiffTab,
    openAgentDiffTab,
    updateAgentDiffTab,
  };
}
