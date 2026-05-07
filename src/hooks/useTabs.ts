import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { buildTabId, findTaskForPath, inferLanguage, isExternalUrl, isImagePath, isTextPreviewPath, joinPath, resolveMarkdownPath } from "../parsers";
import { initialWindowStart } from "../agentDiffWindow";
import { LIVE_COCKPIT_TAB_ID, type AgentDiffTab, type EditRecord, type LiveCockpitTab, type MarkdownMode, type OpenTab, type TaskSummary, type WorkspaceSummary } from "../types";
import { openWorkspacePathInDefaultApp, readWorkspaceAssetDataUrl, readWorkspaceFile, writeWorkspaceFile } from "../services/workspace";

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
  const [markdownModes, setMarkdownModes] = useState<Record<string, MarkdownMode>>({});
  const openingTabIdsRef = useRef<Set<string>>(new Set());
  const autosaveTimeoutsRef = useRef<Record<string, number>>({});

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.id === activeTabId) ?? null,
    [openTabs, activeTabId],
  );

  const isLiveCockpitOpen = useMemo(
    () => openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID),
    [openTabs],
  );

  const markdownMode = useMemo(() => {
    if (!activeTab) return "split" as MarkdownMode;
    if (activeTab.isReadOnly || activeTab.kind === "live-cockpit" || activeTab.kind === "agent-diff") return "preview" as MarkdownMode;
    return markdownModes[activeTab.id] ?? "preview";
  }, [activeTab, markdownModes]);

  const setMarkdownMode: Dispatch<SetStateAction<MarkdownMode>> = (next) => {
    if (!activeTabId || !activeTab || activeTab.isReadOnly || activeTab.kind === "live-cockpit" || activeTab.kind === "agent-diff") {
      return;
    }
    setMarkdownModes((current) => {
      const previous = current[activeTabId] ?? "preview";
      const resolved = typeof next === "function" ? next(previous) : next;
      if (resolved === previous) {
        return current;
      }
      return { ...current, [activeTabId]: resolved };
    });
  };

  useEffect(() => {
    const liveTabIds = new Set(openTabs.map((tab) => tab.id));
    Object.entries(autosaveTimeoutsRef.current).forEach(([tabId, timeoutId]) => {
      if (!liveTabIds.has(tabId)) {
        window.clearTimeout(timeoutId);
        delete autosaveTimeoutsRef.current[tabId];
      }
    });

    openTabs.forEach((tab) => {
      if (tab.isReadOnly || tab.isImage || !tab.isDirty) {
        if (autosaveTimeoutsRef.current[tab.id]) {
          window.clearTimeout(autosaveTimeoutsRef.current[tab.id]);
          delete autosaveTimeoutsRef.current[tab.id];
        }
        return;
      }

      if (autosaveTimeoutsRef.current[tab.id]) {
        window.clearTimeout(autosaveTimeoutsRef.current[tab.id]);
      }

      autosaveTimeoutsRef.current[tab.id] = window.setTimeout(() => {
        delete autosaveTimeoutsRef.current[tab.id];
        void saveTabContent(tab.id, tab.path, tab.content);
      }, 350);
    });
  }, [openTabs]);

  useEffect(() => {
    return () => {
      Object.values(autosaveTimeoutsRef.current).forEach((timeoutId) => window.clearTimeout(timeoutId));
      autosaveTimeoutsRef.current = {};
    };
  }, []);

  async function openFile(path: string, source: "project" | "task-artifact" | "task-cockpit" = "project") {
    const isImage = isImagePath(path);
    const isTextLike = isTextPreviewPath(path);
    if (!isImage && !isTextLike) {
      try {
        await openWorkspacePathInDefaultApp(path);
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(`Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`);
      }
      return;
    }

    const tabId = buildTabId(path, source);
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (existingTab) {
      setActiveTabId(tabId);
      return;
    }
    if (openingTabIdsRef.current.has(tabId)) {
      setActiveTabId(tabId);
      return;
    }
    openingTabIdsRef.current.add(tabId);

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
        source,
        isReadOnly: isImage,
        kind: source === "project" ? "project-file" : "task-artifact",
      };
      setOpenTabs((current) => (current.some((item) => item.id === tabId) ? current : [...current, tab]));
      setActiveTabId(tabId);
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskArtifactForTask(task: TaskSummary, fileName: string) {
    if (fileName === "checklist.md") {
      await openFile(joinPath(task.path, fileName), "task-artifact");
      return;
    }
    const versionFolder = task.latestVersion;
    if (!versionFolder) return;
    await openFile(joinPath(joinPath(task.path, versionFolder), fileName), "task-artifact");
  }

  async function openTaskCockpitForTask(task: TaskSummary | null, shouldActivate = true) {
    const tabId = LIVE_COCKPIT_TAB_ID;
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (openingTabIdsRef.current.has(tabId)) {
      if (shouldActivate) setActiveTabId(tabId);
      return;
    }
    openingTabIdsRef.current.add(tabId);
    try {
      const checklistPath = task ? joinPath(task.path, "checklist.md") : null;
      const checklistContent = checklistPath ? await readWorkspaceFile(checklistPath).catch(() => "") : "";
      const tracePath = task?.latestVersion ? joinPath(joinPath(task.path, task.latestVersion), "trace.md") : null;
      const traceContent = tracePath ? await readWorkspaceFile(tracePath).catch(() => null) : null;
      const tab: LiveCockpitTab = {
        id: tabId,
        path: task?.path ?? LIVE_COCKPIT_TAB_ID,
        name: "Cockpit",
        content: "",
        savedContent: "",
        isDirty: false,
        language: "markdown",
        isMarkdown: true,
        isImage: false,
        imageUrl: null,
        source: "task-cockpit",
        isReadOnly: true,
        kind: "live-cockpit",
        cockpitTaskPath: task?.path ?? undefined,
        cockpitChecklistPath: checklistPath ?? undefined,
        cockpitChecklistContent: checklistContent,
        cockpitTracePath: tracePath,
        cockpitTraceContent: traceContent,
      };
      setOpenTabs((current) => [...current.filter((item) => item.id !== tabId), tab]);
      if (shouldActivate || existingTab) setActiveTabId(tabId);
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to open live cockpit${task ? ` for ${task.id}` : ""}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskCockpit() {
    await openTaskCockpitForTask(selectedTask, true);
  }

  function closeTab(tabId: string) {
    setOpenTabs((current) => {
      const nextTabs = current.filter((tab) => tab.id !== tabId);
      if (activeTabId === tabId) setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
      return nextTabs;
    });
    setMarkdownModes((current) => {
      if (!(tabId in current)) {
        return current;
      }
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
        setWorkspaceError(`Failed to open URL ${href}: ${error instanceof Error ? error.message : String(error)}`);
      }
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
  }

  function handleEditorChange(value: string | undefined) {
    if (!activeTab || activeTab.isReadOnly) return;
    const nextContent = value ?? "";
    setOpenTabs((current) =>
      current.map((tab) =>
        tab.id === activeTab.id ? { ...tab, content: nextContent, isDirty: nextContent !== tab.savedContent } : tab,
      ),
    );
  }

  async function saveTabContent(tabId: string, path: string, content: string) {
    try {
      await writeWorkspaceFile(path, content);
      setOpenTabs((current) =>
        current.map((tab) =>
          tab.id === tabId ? { ...tab, savedContent: content, isDirty: tab.content !== content } : tab,
        ),
      );
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to save file ${path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function refreshOpenCleanTabsFromDisk() {
    const refreshableTabs = openTabs.filter((tab) => {
      if (tab.kind === "git-diff" || tab.kind === "live-cockpit" || tab.kind === "agent-diff") return false;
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
    if (changedTabs.length === 0) {
      return;
    }

    const refreshedById = new Map(changedTabs.map((tab) => [tab.id, tab]));
    setOpenTabs((current) => current.map((tab) => refreshedById.get(tab.id) ?? tab));
  }

  async function refreshActiveTab() {
    if (!activeTab) return;
    if (activeTab.kind === "live-cockpit") {
      const cockpitTask = activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null;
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
        setOpenTabs((current) => current.map((tab) => tab.id === activeTab.id ? { ...tab, content, savedContent: content } : tab));
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(`Failed to refresh ${activeTab.path}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  function openGitDiffTab(path: string, label?: string) {
    const tabId = buildTabId(path, "git-diff");
    const name = label ?? `${path.split("/").pop() ?? path} diff`;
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
      source: "git-diff",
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
      source: "task-cockpit",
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

  function updateAgentDiffTab(tabId: string, patch: Partial<Pick<AgentDiffTab, "agentDiffSelectedIndex" | "agentDiffWindowStart">>) {
    setOpenTabs((current) => current.map((t): OpenTab =>
      t.id === tabId && t.kind === "agent-diff" ? { ...t, ...patch } : t
    ));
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
