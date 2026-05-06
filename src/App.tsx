import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import "@xterm/xterm/css/xterm.css";
import "./App.css";
import type {
  CockpitDiffSelection,
  CreateEntryRequest,
  DeleteEntryRequest,
  EpicSummary,
  ProjectTreeNode,
} from "./types";
import {
  buildProjectTree,
  clamp,
  computeEpicProgressPercent,
  filterVisibleTasks,
  findTaskForPath,
  isCompletedEpic,
  isNewGitStatus,
  isOngoingEpic,
  normalizeNewFileName,
} from "./parsers";
import { Sidebar, type SidebarHandlers } from "./Sidebar";
import { EditorArea, type EditorHandlers } from "./EditorArea";
import { TerminalPanel } from "./TerminalPanel";
import { useUiPreferences } from "./hooks/useUiPreferences";
import { useFileSearch } from "./hooks/useFileSearch";
import { useWorkspaceTree } from "./hooks/useWorkspaceTree";
import { useGitDiff } from "./hooks/useGitDiff";
import { useTabs } from "./hooks/useTabs";
import { useTerminalHarness } from "./hooks/useTerminalHarness";
import { useAutocommitMode } from "./hooks/useAutocommitMode";
import { commitAndPushAll } from "./services/git";
import {
  createWorkspaceDirectory,
  createWorkspaceFile,
  deleteWorkspaceEntry,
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
  const [createEntryRequest, setCreateEntryRequest] = useState<CreateEntryRequest | null>(null);
  const [deleteEntryRequest, setDeleteEntryRequest] = useState<DeleteEntryRequest | null>(null);
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const [isCockpitRailExpanded, setIsCockpitRailExpanded] = useState(false);
  const [activeCockpitRailPanel, setActiveCockpitRailPanel] = useState<"checklist" | "trace">("checklist");
  const [cockpitDiffSelections, setCockpitDiffSelections] = useState<Record<number, CockpitDiffSelection | null>>({});
  const [liveDiffEnabledBySession, setLiveDiffEnabledBySession] = useState<Record<number, boolean>>({});
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);
  const projectTreeRef = useRef<TreeApi<ProjectTreeNode> | null>(null);
  const fileSearchInputRef = useRef<HTMLInputElement | null>(null);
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

  const selectedTask = useMemo(
    () => (workspace && selectedTaskPath ? findTaskForPath(workspace, selectedTaskPath)?.task ?? null : null),
    [workspace, selectedTaskPath],
  );

  const {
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
  } = useTabs({
    workspace,
    selectedTask,
    refreshWorkspaceSummary,
    setWorkspaceError,
  });

  const {
    gitStatus,
    selectedDiffPath,
    setSelectedDiffPath,
    diffOriginalContent,
    diffModifiedContent,
    isLoadingGitStatus,
    isLoadingDiff,
    diffNotice,
    setDiffNotice,
    loadGitStatus,
    loadDiff,
  } = useGitDiff({
    openTabs,
    setWorkspaceError,
  });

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
    turns,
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
    onFileActivity: () => {
      const path = gitContextPath ?? workspace?.root ?? null;
      if (path) void loadGitStatus(path);
      if (selectedDiffPath) void loadDiff(selectedDiffPath);
    },
  });

  const {
    autoCommitEnabled,
    setAutoCommitEnabled,
  } = useAutocommitMode({
    workspaceRoot: workspace?.root ?? null,
    onError: setWorkspaceError,
  });

  // Stable callback — avoids firing TaskCockpitPane's auto-select useEffect on every App render.
  // liveTerminalSessionId is the only dep; it changes at session switches, not on every render.
  const handleSetCockpitDiffSelection = useCallback(
    (selection: CockpitDiffSelection | null) => {
      setCockpitDiffSelections((current) => {
        if (liveTerminalSessionId === null) return current;
        return { ...current, [liveTerminalSessionId]: selection };
      });
    },
    [liveTerminalSessionId],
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

  useEffect(() => {
    if (!workspace) return;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== "visible") {
        return;
      }
      void refreshProjectTree();
      void refreshOpenCleanTabsFromDisk();
    }, 3000);
    return () => window.clearInterval(intervalId);
  }, [workspace, refreshProjectTree, refreshOpenCleanTabsFromDisk]);

  useEffect(() => {
    setIsWhatsLeftExpanded(false);
    setIsCockpitRailExpanded(false);
    setActiveCockpitRailPanel("checklist");
  }, [activeTabId]);

  useEffect(() => {
    if (!isFileSearchVisible) return;
    fileSearchInputRef.current?.focus();
  }, [isFileSearchVisible]);

  useEffect(() => {
    if (activeTab?.tabType === "git-diff") {
      if (selectedDiffPath !== activeTab.path) {
        setSelectedDiffPath(activeTab.path);
      }
      void loadDiff(activeTab.path);
      return;
    }
    if (!selectedDiffPath) {
      setDiffNotice(null);
    }
  }, [activeTab?.tabType, activeTab?.path, selectedDiffPath, openTabs, gitStatus]);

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
  // Git / diff
  // ---------------------------------------------------------------------------

  async function refreshGitStatus() {
    if (!gitContextPath) {
      return;
    }
    await loadGitStatus(gitContextPath);
  }

  async function commitAndPushAllChanges() {
    const targetPath = gitContextPath ?? workspace?.root ?? null;
    if (!targetPath) {
      throw new Error("No git repo in context.");
    }
    const result = await commitAndPushAll(targetPath, "wip: commit all uncommitted files");
    await loadGitStatus(targetPath);
    if (selectedDiffPath) {
      await loadDiff(selectedDiffPath);
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // Harness bridge + terminal session sync
  // ---------------------------------------------------------------------------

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
    onRevealEpic: (epicPath) => void revealFileInProjectBrowser(epicPath),
    onOpenFile: (path, source) => openFile(path, source),
    onToggleDirectory: toggleDirectory,
    onCreateDirectory: createDirectoryInProjectTree,
    onCreateMarkdownFile: (parentPath) => createFileInProjectTree(parentPath, "md"),
    onCreateTextFile: (parentPath) => createFileInProjectTree(parentPath, "txt"),
    onDeleteEntry: (parentPath, targetPath, kind) => setDeleteEntryRequest({ parentPath, targetPath, kind }),
    onRefreshWorkspaceSummary: () => void refreshWorkspaceSummary(),
    onRefreshProjectTree: () => void refreshProjectTree(),
    onRefreshGitStatus: refreshGitStatus,
    onCommitAndPushAll: commitAndPushAllChanges,
    onOpenGitDiff: (path, label) => {
      setSelectedDiffPath(path);
      openGitDiffTab(path, label);
    },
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
    onRefreshTab: () => {
      if (activeTab?.tabType === "git-diff") {
        void loadDiff(activeTab.path);
        return;
      }
      void refreshActiveTab();
    },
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
            markdownModes={markdownModes}
            setMarkdownMode={setMarkdownMode}
            isWhatsLeftExpanded={isWhatsLeftExpanded}
            setIsWhatsLeftExpanded={setIsWhatsLeftExpanded}
            isCockpitRailExpanded={isCockpitRailExpanded}
            setIsCockpitRailExpanded={setIsCockpitRailExpanded}
            activeCockpitRailPanel={activeCockpitRailPanel}
            setActiveCockpitRailPanel={setActiveCockpitRailPanel}
            selectedDiffPath={selectedDiffPath}
            diffOriginalContent={diffOriginalContent}
            diffModifiedContent={diffModifiedContent}
            diffNotice={diffNotice}
            isLoadingDiff={isLoadingDiff}
            workspace={workspace}
            editingNowPath={editingNowPath}
            turns={turns}
            followHarness={followHarness}
            autoCommitEnabled={autoCommitEnabled}
            liveAgentStatus={liveTerminalSessionId !== null ? (sessionStatuses.get(liveTerminalSessionId) ?? "unknown") : "unknown"}
            liveDiffAvailable={liveTerminalSessionId !== null}
            liveDiffEnabled={liveTerminalSessionId !== null ? (liveDiffEnabledBySession[liveTerminalSessionId] ?? true) : false}
            onToggleFollowHarness={() => setFollowHarness((current) => !current)}
            onToggleAutoCommit={() => void setAutoCommitEnabled(!autoCommitEnabled)}
            onToggleLiveDiff={() => {
              if (liveTerminalSessionId === null) return;
              setLiveDiffEnabledBySession((current) => ({
                ...current,
                [liveTerminalSessionId]: !(current[liveTerminalSessionId] ?? true),
              }));
            }}
            cockpitDiffSelection={liveTerminalSessionId !== null ? (cockpitDiffSelections[liveTerminalSessionId] ?? null) : null}
            onSetCockpitDiffSelection={handleSetCockpitDiffSelection}
            onRevealFile={(filePath) => void revealFileInProjectBrowser(filePath)}
            onOpenAgentDiffTab={openAgentDiffTab}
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
            activeSessionId={activeTerminalSessionId}
            liveSessionId={liveTerminalSessionId}
            sessionStatuses={sessionStatuses}
            setActiveSessionId={setActiveTerminalSessionId}
            setLiveSessionId={setLiveTerminalSessionId}
            onSessionCreated={(sessionId) => {
              setTerminalSessionTaskPaths((current) => ({ ...current, [sessionId]: null }));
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
              setCockpitDiffSelections((current) => {
                if (!(sessionId in current)) return current;
                const next = { ...current };
                delete next[sessionId];
                return next;
              });
              setLiveDiffEnabledBySession((current) => {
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
