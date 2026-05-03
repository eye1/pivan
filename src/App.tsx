import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { type TreeApi } from "react-arborist";
import "@xterm/xterm/css/xterm.css";
import "./App.css";
import type {
  AgentStatus,
  CreateEntryRequest,
  DeleteEntryRequest,
  EpicSummary,
  MarkdownMode,
  OpenTab,
  ProjectTreeNode,
  TaskSummary,
  WorkspaceSummary,
} from "./types";
import { LIVE_COCKPIT_TAB_ID } from "./types";
import {
  buildProjectTree,
  buildTabId,
  clamp,
  computeEpicProgressPercent,
  filterVisibleTasks,
  findTaskForPath,
  inferLanguage,
  isCompletedEpic,
  isExternalUrl,
  isImagePath,
  isNewGitStatus,
  isOngoingEpic,
  isTextPreviewPath,
  joinPath,
  normalizeNewFileName,
  resolveMarkdownPath,
} from "./parsers";
import { Sidebar, type SidebarHandlers } from "./Sidebar";
import { EditorArea, type EditorHandlers } from "./EditorArea";
import { TerminalPanel } from "./TerminalPanel";
import { useUiPreferences } from "./hooks/useUiPreferences";
import { useFileSearch } from "./hooks/useFileSearch";
import { useWorkspaceTree } from "./hooks/useWorkspaceTree";
import { useGitDiff } from "./hooks/useGitDiff";
import { useTerminalHarness } from "./hooks/useTerminalHarness";
import {
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  openWorkspacePathInDefaultApp,
  readWorkspaceAssetDataUrl,
  readWorkspaceFile,
  writeWorkspaceFile,
} from "./services/workspace";

function App() {
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const {
    sidebarView,
    setSidebarView,
    sidebarWidth,
    setSidebarWidth,
    terminalHeight,
    setTerminalHeight,
    followHarness,
    setFollowHarness,
    hideDone,
    setHideDone,
  } = useUiPreferences();
  const [selectedEpicId, setSelectedEpicId] = useState<string | null>(null);
  const [selectedTaskPath, setSelectedTaskPath] = useState<string | null>(null);
  const [browsedTaskPath, setBrowsedTaskPath] = useState<string | null>(null);
  const [openTabs, setOpenTabs] = useState<OpenTab[]>([]);
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  const [markdownMode, setMarkdownMode] = useState<MarkdownMode>("split");
  const [createEntryRequest, setCreateEntryRequest] = useState<CreateEntryRequest | null>(null);
  const [deleteEntryRequest, setDeleteEntryRequest] = useState<DeleteEntryRequest | null>(null);
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const [isActivityExpanded, setIsActivityExpanded] = useState(false);
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);
  const projectTreeRef = useRef<TreeApi<ProjectTreeNode> | null>(null);
  const fileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const openingTabIdsRef = useRef<Set<string>>(new Set());
  const autosaveTimeoutsRef = useRef<Record<string, number>>({});
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

  const {
    workspace,
    directoryEntries,
    expandedPaths,
    setExpandedPaths,
    loadingDirectories,
    loadWorkspaceFromCurrentDirectory,
    refreshWorkspaceSummary,
    ensureDirectoryLoaded,
    refreshProjectTree,
    toggleDirectory,
    revealFileInProjectBrowser,
    revealTaskPathInProjectBrowser,
  } = useWorkspaceTree({
    projectTreeRef,
    setSidebarView,
    setWorkspaceError,
    setSelectedEpicId,
    setSelectedTaskPath,
    setBrowsedTaskPath,
  });

  const {
    isFileSearchVisible,
    setIsFileSearchVisible,
    fileSearchQuery,
    setFileSearchQuery,
    fileSearchResults,
    isSearchingFiles,
  } = useFileSearch({
    enabled: Boolean(workspace) && sidebarView === "project",
    onError: setWorkspaceError,
  });

  const {
    gitStatus,
    selectedDiffPath,
    setSelectedDiffPath,
    markdownDiff,
    setMarkdownDiff,
    isLoadingGitStatus,
    isLoadingDiff,
    markdownDiffNotice,
    setMarkdownDiffNotice,
    loadGitStatus,
    loadDiff,
  } = useGitDiff({
    openTabs,
    setWorkspaceError,
  });

  const activeTab = useMemo(
    () => openTabs.find((tab) => tab.id === activeTabId) ?? null,
    [openTabs, activeTabId],
  );

  const {
    activeTerminalSessionId,
    setActiveTerminalSessionId,
    liveTerminalSessionId,
    setLiveTerminalSessionId,
    sessionStatuses,
    setTerminalSessionTaskPaths,
    setSessionActivity,
    setSessionStatuses,
    editingNowPath,
    touchedFiles,
    syncTaskSelectionForTerminalSession,
  } = useTerminalHarness({
    followHarness,
    workspace,
    openTabs,
    activeTabId,
    refreshWorkspaceSummary,
    openTaskCockpitForTask,
    setSelectedEpicId,
    setSelectedTaskPath,
    setBrowsedTaskPath,
    setSidebarView,
    setOpenTabs,
  });

  const isLiveCockpitOpen = useMemo(
    () => openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID),
    [openTabs],
  );

  const groupedEpics = useMemo(() => {
    const epics = workspace?.epics ?? [];
    const visibleTaskCount = (epic: EpicSummary) => filterVisibleTasks(epic.tasks, hideDone).length;

    const ongoing = [...epics.filter(isOngoingEpic)]
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0)
      .sort((left, right) => computeEpicProgressPercent(left.tasks) - computeEpicProgressPercent(right.tasks));
    const initiatives = epics.filter((epic) => !isOngoingEpic(epic));
    const activeInitiatives = initiatives
      .filter((epic) => !isCompletedEpic(epic))
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0);
    const completedInitiatives = initiatives.filter(isCompletedEpic);

    return {
      ongoing,
      activeInitiatives,
      completedInitiatives: hideDone ? [] : completedInitiatives,
    };
  }, [workspace, hideDone]);

  const selectedTask = useMemo(
    () => (workspace && selectedTaskPath ? findTaskForPath(workspace, selectedTaskPath)?.task ?? null : null),
    [workspace, selectedTaskPath],
  );

  const highlightedTaskPath = browsedTaskPath ?? selectedTaskPath;

  const rootEntries = workspace ? directoryEntries[workspace.root] ?? [] : [];
  const projectTreeData = useMemo(
    () => buildProjectTree(rootEntries, directoryEntries),
    [rootEntries, directoryEntries],
  );

  const projectSelection = useMemo(() => {
    const activeProjectTab = openTabs.find((tab) => tab.id === activeTabId && tab.source === "project");
    return activeProjectTab?.path ?? null;
  }, [openTabs, activeTabId]);

  const gitContextPath = useMemo(() => {
    if (activeTab?.source === "project") {
      return activeTab.path;
    }
    return workspace?.root ?? null;
  }, [activeTab, workspace]);

  const groupedGitFiles = useMemo(() => {
    const files = gitStatus?.files ?? [];
    return {
      changed: files.filter((file) => !isNewGitStatus(file.status)),
      added: files.filter((file) => isNewGitStatus(file.status)),
    };
  }, [gitStatus]);

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  useEffect(() => {
    void loadWorkspaceFromCurrentDirectory(setOpenTabs, setActiveTabId);
  }, []);

  useEffect(() => {
    const maybeRefreshWorkspace = () => {
      const now = Date.now();
      if (now - lastWorkspaceRefreshAtRef.current < 1500) {
        return;
      }
      lastWorkspaceRefreshAtRef.current = now;
      void refreshWorkspaceSummary();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        maybeRefreshWorkspace();
      }
    };

    window.addEventListener("focus", maybeRefreshWorkspace);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("focus", maybeRefreshWorkspace);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [selectedEpicId, selectedTaskPath, browsedTaskPath, expandedPaths]);

  useEffect(() => {
    if (!workspace || !gitContextPath) return;
    void loadGitStatus(gitContextPath);
  }, [workspace, gitContextPath]);

  useEffect(() => { setIsWhatsLeftExpanded(false); }, [activeTabId]);

  useEffect(() => {
    if (!isFileSearchVisible) return;
    fileSearchInputRef.current?.focus();
  }, [isFileSearchVisible]);

  useEffect(() => {
    const liveTabIds = new Set(openTabs.map((tab) => tab.id));
    Object.entries(autosaveTimeoutsRef.current).forEach(([tabId, timeoutId]) => {
      if (!liveTabIds.has(tabId)) { window.clearTimeout(timeoutId); delete autosaveTimeoutsRef.current[tabId]; }
    });
    openTabs.forEach((tab) => {
      if (tab.isReadOnly || tab.isImage || !tab.isDirty) {
        if (autosaveTimeoutsRef.current[tab.id]) { window.clearTimeout(autosaveTimeoutsRef.current[tab.id]); delete autosaveTimeoutsRef.current[tab.id]; }
        return;
      }
      if (autosaveTimeoutsRef.current[tab.id]) window.clearTimeout(autosaveTimeoutsRef.current[tab.id]);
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

  useEffect(() => {
    if (!selectedDiffPath) { setMarkdownDiff(null); setMarkdownDiffNotice(null); return; }
    void loadDiff(selectedDiffPath);
  }, [selectedDiffPath, openTabs, gitStatus]);

  function withGlobalDrag(cursor: string, handleMove: (event: MouseEvent) => void, handleEnd?: () => void) {
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = cursor;
    document.body.style.userSelect = "none";
    const onMouseMove = (event: MouseEvent) => handleMove(event);
    const onMouseUp = () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      handleEnd?.();
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
  }

  function startSidebarResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = workspaceLayoutRef.current;
    if (!layout) return;
    const layoutRect = layout.getBoundingClientRect();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const maxWidth = Math.max(280, Math.min(520, layoutRect.width - 360));
    withGlobalDrag("col-resize", (moveEvent) => {
      setSidebarWidth(clamp(startWidth + (moveEvent.clientX - startX), 240, maxWidth));
    });
  }

  function startTerminalResize(event: ReactMouseEvent<HTMLDivElement>) {
    event.preventDefault();
    const layout = workspaceLayoutRef.current;
    if (!layout) return;
    const layoutRect = layout.getBoundingClientRect();
    const startY = event.clientY;
    const startHeight = terminalHeight;
    const maxHeight = Math.max(220, Math.min(layoutRect.height - 220, Math.floor(layoutRect.height * 0.7)));
    withGlobalDrag("row-resize", (moveEvent) => {
      setTerminalHeight(clamp(startHeight - (moveEvent.clientY - startY), 180, maxHeight));
    });
  }

  // ---------------------------------------------------------------------------
  // Workspace + file tree
  // ---------------------------------------------------------------------------

  function createDirectoryInProjectTree(parentPath: string) {
    setCreateEntryRequest({ parentPath, kind: "directory", value: "" });
  }

  function createFileInProjectTree(parentPath: string, extension: "md" | "txt") {
    setCreateEntryRequest({ parentPath, kind: extension, value: extension === "md" ? "notes.md" : "notes.txt" });
  }

  async function submitCreateEntryRequest() {
    if (!createEntryRequest) return;
    const { parentPath, kind, value } = createEntryRequest;
    const trimmedValue = value.trim();
    if (!trimmedValue) { setWorkspaceError(`Please enter a ${kind === "directory" ? "folder" : `.${kind} file`} name.`); return; }
    try {
      if (kind === "directory") {
        const createdPath = await createWorkspaceDirectory(parentPath, trimmedValue);
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) => (current.includes(parentPath) ? current : [...current, parentPath]));
        projectTreeRef.current?.open(parentPath);
        projectTreeRef.current?.select(createdPath, { focus: false });
      } else {
        const normalizedName = normalizeNewFileName(trimmedValue, kind);
        if (!normalizedName) { setWorkspaceError(`Please enter a .${kind} file name.`); return; }
        const createdPath = await createWorkspaceFile(parentPath, normalizedName, "");
        await ensureDirectoryLoaded(parentPath, true);
        setExpandedPaths((current) => (current.includes(parentPath) ? current : [...current, parentPath]));
        projectTreeRef.current?.open(parentPath);
        await openFile(createdPath, "project");
      }
      setWorkspaceError(null);
      setCreateEntryRequest(null);
    } catch (error) {
      setWorkspaceError(
        kind === "directory"
          ? `Failed to create folder in ${parentPath}: ${error instanceof Error ? error.message : String(error)}`
          : `Failed to create .${kind} file in ${parentPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async function submitDeleteEntryRequest() {
    if (!deleteEntryRequest) return;
    const { parentPath, targetPath, kind } = deleteEntryRequest;
    try {
      await deleteWorkspaceEntry(targetPath);
      await ensureDirectoryLoaded(parentPath, true);
      setOpenTabs((current) => {
        const nextTabs = current.filter((tab) => tab.path !== targetPath && !tab.path.startsWith(`${targetPath}/`));
        if (activeTabId && !nextTabs.some((tab) => tab.id === activeTabId)) {
          setActiveTabId(nextTabs[nextTabs.length - 1]?.id ?? null);
        }
        return nextTabs;
      });
      if (selectedDiffPath === targetPath || (selectedDiffPath?.startsWith(`${targetPath}/`) ?? false)) {
        setSelectedDiffPath(null);
      }
      setWorkspaceError(null);
      setDeleteEntryRequest(null);
    } catch (error) {
      setWorkspaceError(`Failed to delete ${kind === "directory" ? "folder" : "file"} ${targetPath}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // File / tab operations
  // ---------------------------------------------------------------------------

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
      if (existingTab.isMarkdown && existingTab.isReadOnly) setMarkdownMode("preview");
      return;
    }
    if (openingTabIdsRef.current.has(tabId)) { setActiveTabId(tabId); return; }
    openingTabIdsRef.current.add(tabId);

    try {
      const content = isImage ? "" : await readWorkspaceFile(path);
      const name = path.split("/").pop() ?? path;
      const tab: OpenTab = {
        id: tabId, path, name, content, savedContent: content, isDirty: false,
        language: inferLanguage(path),
        isMarkdown: path.toLowerCase().endsWith(".md"),
        isImage, imageUrl: isImage ? await readWorkspaceAssetDataUrl(path) : null,
        source, isReadOnly: isImage,
      };
      setOpenTabs((current) => (current.some((item) => item.id === tabId) ? current : [...current, tab]));
      setActiveTabId(tabId);
      setWorkspaceError(null);
      if (tab.isMarkdown) setMarkdownMode("preview");
    } catch (error) {
      setWorkspaceError(`Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskArtifactForTask(task: TaskSummary, fileName: string) {
    if (fileName === "checklist.md") { await openFile(joinPath(task.path, fileName), "task-artifact"); return; }
    const versionFolder = task.latestVersion;
    if (!versionFolder) return;
    await openFile(joinPath(joinPath(task.path, versionFolder), fileName), "task-artifact");
  }

  async function openTaskCockpitForTask(task: TaskSummary | null, shouldActivate = true) {
    const tabId = LIVE_COCKPIT_TAB_ID;
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (openingTabIdsRef.current.has(tabId)) { if (shouldActivate) setActiveTabId(tabId); return; }
    openingTabIdsRef.current.add(tabId);
    try {
      const checklistPath = task ? joinPath(task.path, "checklist.md") : null;
      const checklistContent = checklistPath ? await readWorkspaceFile(checklistPath).catch(() => "") : "";
      const tracePath = task?.latestVersion ? joinPath(joinPath(task.path, task.latestVersion), "trace.md") : null;
      const traceContent = tracePath ? await readWorkspaceFile(tracePath).catch(() => null) : null;
      const tab: OpenTab = {
        id: tabId, path: task?.path ?? LIVE_COCKPIT_TAB_ID, name: "Cockpit",
        content: "", savedContent: "", isDirty: false, language: "markdown",
        isMarkdown: true, isImage: false, imageUrl: null, source: "task-cockpit", isReadOnly: true,
        cockpitTaskPath: task?.path ?? undefined,
        cockpitChecklistPath: checklistPath ?? undefined,
        cockpitChecklistContent: checklistContent,
        cockpitTracePath: tracePath,
        cockpitTraceContent: traceContent,
      };
      setOpenTabs((current) => [...current.filter((item) => item.id !== tabId), tab]);
      if (shouldActivate || existingTab) setActiveTabId(tabId);
      setMarkdownMode("preview");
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
  }

  async function handleMarkdownLinkClick(tab: OpenTab, href: string | undefined) {
    if (!href) return;
    if (isExternalUrl(href)) {
      try { await openUrl(href); setWorkspaceError(null); }
      catch (error) { setWorkspaceError(`Failed to open URL ${href}: ${error instanceof Error ? error.message : String(error)}`); }
      return;
    }
    const resolvedPath = resolveMarkdownPath(tab.path, href);
    if (!resolvedPath || resolvedPath.startsWith("#")) return;
    try { await openFile(resolvedPath, tab.source as "project" | "task-artifact" | "task-cockpit"); setWorkspaceError(null); }
    catch (error) { setWorkspaceError(`Failed to open link ${href}: ${error instanceof Error ? error.message : String(error)}`); }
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

  // ---------------------------------------------------------------------------
  // Git / diff
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // Harness bridge + terminal session sync
  // ---------------------------------------------------------------------------

  async function refreshActiveTab() {
    if (!activeTab) return;
    if (activeTab.source === "task-cockpit") {
      const cockpitTask = activeTab.cockpitTaskPath && workspace ? findTaskForPath(workspace, activeTab.cockpitTaskPath)?.task ?? null : null;
      await openTaskCockpitForTask(cockpitTask, true);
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

  function updateAgentDiffTab(tabId: string, patch: Partial<Pick<OpenTab, "agentDiffSelectedIndex" | "agentDiffWindowStart">>) {
    setOpenTabs((current) => current.map((t) => t.id === tabId ? { ...t, ...patch } : t));
  }

  // ---------------------------------------------------------------------------
  // Prop bundles
  // ---------------------------------------------------------------------------

  const sidebarHandlers: SidebarHandlers = {
    onToggleEpic: (epicId) => {
      if (selectedEpicId === epicId) { setSelectedEpicId(null); return; }
      setSelectedEpicId(epicId);
    },
    onOpenTask: (task) => setBrowsedTaskPath(task.path),
    onOpenTaskArtifact: (task, fileName) => void openTaskArtifactForTask(task, fileName),
    onRevealTask: (taskPath) => void revealTaskPathInProjectBrowser(taskPath),
    onOpenFile: (path, source) => openFile(path, source),
    onToggleDirectory: toggleDirectory,
    onCreateDirectory: createDirectoryInProjectTree,
    onCreateMarkdownFile: (parentPath) => createFileInProjectTree(parentPath, "md"),
    onCreateTextFile: (parentPath) => createFileInProjectTree(parentPath, "txt"),
    onDeleteEntry: (parentPath, targetPath, kind) => setDeleteEntryRequest({ parentPath, targetPath, kind }),
    onRefreshWorkspaceSummary: () => void refreshWorkspaceSummary(),
    onRefreshProjectTree: () => void refreshProjectTree(),
    onToggleCockpit: () => void openTaskCockpit(),
  };

  const editorHandlers: EditorHandlers = {
    onCloseTab: closeTab,
    onSelectTab: setActiveTabId,
    onEditorChange: handleEditorChange,
    onMarkdownLinkClick: (tab, href) => void handleMarkdownLinkClick(tab, href),
    onOpenTaskArtifact: (task, fileName) => void openTaskArtifactForTask(task, fileName),
    onRevealTask: (taskPath) => void revealTaskPathInProjectBrowser(taskPath),
    onOpenFile: (fileName, source) => openFile(fileName, source),
    onRefreshTab: () => void refreshActiveTab(),
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  return (
    <div className="app-shell">
      {workspaceError ? (
        <div className="error-banner">
          <span className="error-banner-message">{workspaceError}</span>
          <button type="button" className="error-banner-dismiss" onClick={() => setWorkspaceError(null)}>×</button>
        </div>
      ) : null}

      <main
        ref={workspaceLayoutRef}
        className="workspace-layout"
        style={{
          ["--sidebar-width" as string]: `${sidebarWidth}px`,
          ["--terminal-height" as string]: `${terminalHeight}px`,
        }}
      >
        <div className="top-layout">
          <Sidebar
            sidebarView={sidebarView}
            setSidebarView={setSidebarView}
            isLiveCockpitOpen={isLiveCockpitOpen}
            workspaceRoot={workspace?.root ?? null}
            groupedEpics={groupedEpics}
            selectedEpicId={selectedEpicId}
            highlightedTaskPath={highlightedTaskPath}
            hideDone={hideDone}
            setHideDone={setHideDone}
            gitStatus={gitStatus}
            isLoadingGitStatus={isLoadingGitStatus}
            groupedGitFiles={groupedGitFiles}
            selectedDiffPath={selectedDiffPath}
            setSelectedDiffPath={setSelectedDiffPath}
            isFileSearchVisible={isFileSearchVisible}
            setIsFileSearchVisible={setIsFileSearchVisible}
            fileSearchQuery={fileSearchQuery}
            setFileSearchQuery={setFileSearchQuery}
            fileSearchResults={fileSearchResults}
            isSearchingFiles={isSearchingFiles}
            projectTreeRef={projectTreeRef as RefObject<TreeApi<ProjectTreeNode> | null>}
            projectTreeData={projectTreeData}
            expandedPaths={expandedPaths}
            loadingDirectories={loadingDirectories}
            projectSelection={projectSelection}
            fileSearchInputRef={fileSearchInputRef as RefObject<HTMLInputElement | null>}
            handlers={sidebarHandlers}
          />

          <div
            className="panel-resizer vertical-resizer"
            onMouseDown={startSidebarResize}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
          />

          <EditorArea
            sidebarView={sidebarView}
            openTabs={openTabs}
            activeTabId={activeTabId}
            activeTab={activeTab ?? undefined}
            markdownMode={markdownMode}
            setMarkdownMode={setMarkdownMode}
            isWhatsLeftExpanded={isWhatsLeftExpanded}
            setIsWhatsLeftExpanded={setIsWhatsLeftExpanded}
            isActivityExpanded={isActivityExpanded}
            setIsActivityExpanded={setIsActivityExpanded}
            selectedDiffPath={selectedDiffPath}
            diffContent={markdownDiff}
            diffNotice={markdownDiffNotice}
            isLoadingDiff={isLoadingDiff}
            workspace={workspace}
            editingNowPath={liveTerminalSessionId !== null ? (sessionActivity[liveTerminalSessionId]?.editingNowPath ?? null) : null}
            touchedFiles={liveTerminalSessionId !== null ? (sessionActivity[liveTerminalSessionId]?.touchedFiles ?? []) : []}
            onRevealFile={(filePath) => void revealFileInProjectBrowser(filePath)}
            onUpdateAgentDiffTab={updateAgentDiffTab}
            handlers={editorHandlers}
          />
        </div>

        <div
          className="panel-resizer horizontal-resizer"
          onMouseDown={startTerminalResize}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal"
        />

        <section className="panel bottom-panel">
          <TerminalPanel
            workspaceRoot={workspace?.root ?? null}
            activeFilePath={activeTab?.path ?? null}
            selectedTaskPath={selectedTaskPath}
            terminalHeight={terminalHeight}
            followHarness={followHarness}
            activeSessionId={activeTerminalSessionId}
            liveSessionId={liveTerminalSessionId}
            sessionStatuses={sessionStatuses}
            setFollowHarness={setFollowHarness}
            setActiveSessionId={setActiveTerminalSessionId}
            setLiveSessionId={setLiveTerminalSessionId}
            onSessionCreated={(sessionId) => {
              setTerminalSessionTaskPaths((current) => ({ ...current, [sessionId]: null }));
              void syncTaskSelectionForTerminalSession(sessionId, null, null);
            }}
            onSessionSelected={(sessionId) => void syncTaskSelectionForTerminalSession(sessionId)}
            onSessionClosed={(sessionId) => {
              setTerminalSessionTaskPaths((current) => {
                if (!(sessionId in current)) return current;
                const next = { ...current };
                delete next[sessionId];
                return next;
              });
              setSessionActivity((current) => {
                if (!(sessionId in current)) return current;
                const next = { ...current };
                delete next[sessionId];
                return next;
              });
              setSessionStatuses((current) => {
                if (!current.has(sessionId)) return current;
                const next = new Map(current);
                next.delete(sessionId);
                return next;
              });
            }}
          />
        </section>
      </main>

      {createEntryRequest ? (
        <div className="modal-backdrop" onClick={() => setCreateEntryRequest(null)}>
          <div
            className="modal-card"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter") { event.preventDefault(); void submitCreateEntryRequest(); }
            }}
          >
            <div className="hero-title modal-title">
              {createEntryRequest.kind === "directory" ? "New folder" : `New .${createEntryRequest.kind} file`}
            </div>
            <input
              className="modal-input"
              autoFocus
              value={createEntryRequest.value}
              onChange={(event) => setCreateEntryRequest((current) => (current ? { ...current, value: event.target.value } : current))}
            />
            <div className="artifact-actions modal-actions">
              <button className="secondary-button compact-button" onClick={() => setCreateEntryRequest(null)}>Cancel</button>
              <button className="secondary-button compact-button active-toggle" onClick={() => void submitCreateEntryRequest()}>Create</button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteEntryRequest ? (
        <div className="modal-backdrop" onClick={() => setDeleteEntryRequest(null)}>
          <div className="modal-card" onClick={(event) => event.stopPropagation()}>
            <div className="hero-title modal-title">
              {deleteEntryRequest.kind === "directory" ? "Delete folder" : "Delete file"}
            </div>
            <p className="modal-copy">
              Delete <code>{deleteEntryRequest.targetPath.split("/").pop() ?? deleteEntryRequest.targetPath}</code>?
            </p>
            {deleteEntryRequest.kind === "directory" ? (
              <p className="modal-copy danger-copy">This removes the folder and everything inside it.</p>
            ) : null}
            <div className="artifact-actions modal-actions">
              <button className="secondary-button compact-button" onClick={() => setDeleteEntryRequest(null)}>Cancel</button>
              <button className="secondary-button compact-button danger-button" onClick={() => void submitDeleteEntryRequest()}>Delete</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default App;
