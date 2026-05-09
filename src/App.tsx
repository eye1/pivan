import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import "@xterm/xterm/css/xterm.css";
import "./App.css";
import type {
  EpicSummary,
  ProjectTreeNode,
} from "./types";
import {
  buildProjectTree,
  computeEpicProgressPercent,
  filterVisibleTasks,
  findTaskForPath,
  isCompletedEpic,
  isNewGitStatus,
  isOngoingEpic,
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
import { useDictation } from "./hooks/useDictation";
import { useReviewComments } from "./hooks/useReviewComments";
import { useCockpitSessionState } from "./hooks/useCockpitSessionState";
import { usePanelResize } from "./hooks/usePanelResize";
import { useFileEntryActions } from "./hooks/useFileEntryActions";
import { useSelectionState } from "./hooks/useSelectionState";
import { commitAndPushAll } from "./services/git";

function App() {
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const {
    sidebarView,
    setSidebarView,
    sidebarWidth,
    setSidebarWidth,
    terminalHeight,
    setTerminalHeight,
    hideDone,
    setHideDone,
    isCockpitRailExpanded,
    setIsCockpitRailExpanded,
    activeCockpitRailPanel,
    setActiveCockpitRailPanel,
  } = useUiPreferences();

  const [sidebarHidden, setSidebarHidden] = useState<boolean>(() => {
    const stored = localStorage.getItem("repohub-gui.sidebar-hidden");
    return stored === "true";
  });

  useEffect(() => {
    localStorage.setItem("repohub-gui.sidebar-hidden", String(sidebarHidden));
  }, [sidebarHidden]);

  const [cockpitRailWidth, setCockpitRailWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem("repohub-gui.cockpit-rail-width"));
    return Number.isFinite(stored) && stored > 0 ? stored : 280;
  });

  useEffect(() => {
    localStorage.setItem("repohub-gui.cockpit-rail-width", String(cockpitRailWidth));
  }, [cockpitRailWidth]);

  const {
    selectedEpicId,
    selectedTaskPath,
    browsedTaskPath,
    setSelectedEpicId,
    setSelectedTaskPath,
    setBrowsedTaskPath,
  } = useSelectionState();
  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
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

  const {
    dictationState,
    toggleDictation,
  } = useDictation();

  const {
    cockpitDiffSelection,
    liveDiffEnabled,
    handleSetCockpitDiffSelection,
    toggleLiveDiff,
    cleanupSession: cleanupCockpitSession,
  } = useCockpitSessionState(liveTerminalSessionId);

  const {
    commentsForLiveSession,
    commentsForSelectedTurn,
    overallForTurn,
    setOverallForTurn,
    addCommentForSession,
    updateCommentForSession,
    deleteCommentForSession,
    clearTurnCommentsForSession,
  } = useReviewComments(liveTerminalSessionId, turns);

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
    const activeProjectTab = openTabs.find((tab) => tab.id === activeTabId && tab.kind === "project-file");
    return activeProjectTab?.path ?? null;
  }, [openTabs, activeTabId]);

  const gitContextPath = useMemo(() => {
    if (activeTab?.kind === "project-file") {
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
      void refreshProjectTree(true); // silent=true: no loading indicators during background poll
      void refreshOpenCleanTabsFromDisk();
    }, 3000);
    return () => window.clearInterval(intervalId);
  }, [workspace, refreshProjectTree, refreshOpenCleanTabsFromDisk]);

  useEffect(() => {
    setIsWhatsLeftExpanded(false);
  }, [activeTabId]);

  useEffect(() => {
    if (!isFileSearchVisible) return;
    fileSearchInputRef.current?.focus();
  }, [isFileSearchVisible]);

  useEffect(() => {
    if (activeTab?.kind === "git-diff") {
      if (selectedDiffPath !== activeTab.path) {
        setSelectedDiffPath(activeTab.path);
      }
      void loadDiff(activeTab.path);
      return;
    }
    if (!selectedDiffPath) {
      setDiffNotice(null);
    }
  }, [activeTab?.kind, activeTab?.path, selectedDiffPath, openTabs, gitStatus]);

  const { startSidebarResize, startTerminalResize } = usePanelResize(
    workspaceLayoutRef,
    sidebarWidth,
    setSidebarWidth,
    terminalHeight,
    setTerminalHeight,
  );

  const {
    createEntryRequest,
    setCreateEntryRequest,
    deleteEntryRequest,
    setDeleteEntryRequest,
    createDirectoryInProjectTree,
    createFileInProjectTree,
    submitCreateEntryRequest,
    submitDeleteEntryRequest,
  } = useFileEntryActions({
    workspaceError,
    setWorkspaceError,
    activeTabId,
    setActiveTabId,
    setOpenTabs,
    selectedDiffPath,
    setSelectedDiffPath,
    ensureDirectoryLoaded,
    setExpandedPaths,
    projectTreeRef,
    openFile,
  });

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
    onOpenGitDiff: (path) => {
      setSelectedDiffPath(path);
      openGitDiffTab(path);
    },
    onToggleCockpit: () => void openTaskCockpit(),
    onToggleDictation: toggleDictation,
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
      if (activeTab?.kind === "git-diff") {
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
        <div className={`top-layout${sidebarHidden ? " sidebar-collapsed" : ""}`}>
          <Sidebar
            sidebarView={sidebarView}
            setSidebarView={setSidebarView}
            isLiveCockpitOpen={isLiveCockpitOpen}
            isDictationListening={dictationState.kind === "listening"}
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
          >
            <button
              className="sidebar-collapse-btn"
              onClick={(e) => { e.stopPropagation(); setSidebarHidden(true); }}
              title="Hide sidebar"
              aria-label="Hide sidebar"
            >
              ◀
            </button>
          </div>

          <button
            className="sidebar-show-toggle"
            onClick={() => setSidebarHidden(false)}
            title="Show sidebar"
            aria-label="Show sidebar"
          >
            ▶
          </button>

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
            cockpitRailWidth={cockpitRailWidth}
            setCockpitRailWidth={setCockpitRailWidth}
            selectedDiffPath={selectedDiffPath}
            diffOriginalContent={diffOriginalContent}
            diffModifiedContent={diffModifiedContent}
            diffNotice={diffNotice}
            isLoadingDiff={isLoadingDiff}
            workspace={workspace}
            editingNowPath={editingNowPath}
            turns={turns}
            autoCommitEnabled={autoCommitEnabled}
            liveAgentStatus={liveTerminalSessionId !== null ? (sessionStatuses.get(liveTerminalSessionId) ?? "unknown") : "unknown"}
            liveDiffAvailable={liveTerminalSessionId !== null}
            liveDiffEnabled={liveDiffEnabled}
            onToggleAutoCommit={() => void setAutoCommitEnabled(!autoCommitEnabled)}
            onToggleLiveDiff={toggleLiveDiff}
            cockpitDiffSelection={cockpitDiffSelection}
            onSetCockpitDiffSelection={handleSetCockpitDiffSelection}
            onRevealFile={(filePath) => void revealFileInProjectBrowser(filePath)}
            onOpenAgentDiffTab={openAgentDiffTab}
            onUpdateAgentDiffTab={updateAgentDiffTab}
            commentsForLiveSession={commentsForLiveSession}
            commentsForSelectedTurn={commentsForSelectedTurn}
            overallForTurn={overallForTurn}
            setOverallForTurn={setOverallForTurn}
            addCommentForSession={addCommentForSession}
            updateCommentForSession={updateCommentForSession}
            deleteCommentForSession={deleteCommentForSession}
            clearTurnCommentsForSession={clearTurnCommentsForSession}
            liveTerminalSessionId={liveTerminalSessionId}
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
              cleanupCockpitSession(sessionId);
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
