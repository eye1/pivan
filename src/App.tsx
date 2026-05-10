import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import "@xterm/xterm/css/xterm.css";
import "./App.css";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import { sessionEnded } from "./store/slices/harnessSlice";
import { sessionEnded as sessionsSessionEnded, cockpitDiffSelected, liveDiffToggled, reviewCommentAdded, reviewCommentUpdated, reviewCommentDeleted, turnCommentsCleared, overallCommentSet } from "./store/slices/sessionsSlice";
import { epicToggled, taskOpened } from "./store/slices/selectionSlice";
import { workspaceErrorSet, sidebarHiddenSet, cockpitRailWidthChanged } from "./store/slices/uiPrefsSlice";
import { selectCockpitDiffSelection, selectLiveDiffEnabled, selectCommentsForLiveSession } from "./store/selectors/sessionsSelectors";
import { selectSelectedEpicId, selectSelectedTaskPath, selectBrowsedTaskPath, selectHighlightedTaskPath } from "./store/selectors/selectionSelectors";
import { selectWorkspaceError, selectSidebarHidden, selectCockpitRailWidth } from "./store/selectors/uiPrefsSelectors";
import { selectLiveCockpitTab } from "./store/selectors/tabsSelectors";
import { tabClosed } from "./store/slices/tabsSlice";
import { openStandbyCockpit } from "./store/thunks/tabsThunks";
import type {
  CockpitDiffSelection,
  EpicSummary,
  ProjectTreeNode,
} from "./types";
import { LIVE_COCKPIT_TAB_ID } from "./types";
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
import { usePanelResize } from "./hooks/usePanelResize";
import { useFileEntryActions } from "./hooks/useFileEntryActions";

import { commitAndPushAll } from "./services/git";
import { store } from "./store/store";
import { startHarnessListener } from "./store/harnessListener";

function App() {
  const dispatch = useAppDispatch();
  const workspaceError = useAppSelector(selectWorkspaceError);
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

  const sidebarHidden = useAppSelector(selectSidebarHidden);
  const cockpitRailWidth = useAppSelector(selectCockpitRailWidth);

  // ---- Redux-backed selection state (was useSelectionState) ----
  const selectedEpicId = useAppSelector(selectSelectedEpicId);
  const selectedTaskPath = useAppSelector(selectSelectedTaskPath);
  const browsedTaskPath = useAppSelector(selectBrowsedTaskPath);
  const highlightedTaskPath = useAppSelector(selectHighlightedTaskPath);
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
  });

  const selectedTask = useMemo(
    () => (workspace && selectedTaskPath ? findTaskForPath(workspace, selectedTaskPath)?.task ?? null : null),
    [workspace, selectedTaskPath],
  );

  const {
    openTabs,
    activeTabId,
    setActiveTabId,
    markdownModes,
    activeTab,
    isLiveCockpitOpen,
    openTaskArtifactForTask,
    openFile,
    closeTab,
    handleMarkdownLinkClick,
    refreshOpenCleanTabsFromDisk,
    refreshActiveTab,
    openGitDiffTab,
    openAgentDiffTab,
    updateAgentDiffTab,
  } = useTabs({
    workspace,
    selectedTask,
    refreshWorkspaceSummary,
  });

  const hasVirtualCockpit = useAppSelector(selectLiveCockpitTab) !== null;

  // V3.3 — useTerminalHarness is now parameterless (Tauri listener in harnessListener.ts)
  const {
    activeTerminalSessionId,
    setActiveTerminalSessionId,
    liveTerminalSessionId,
    setLiveTerminalSessionId,
    sessionStatuses,
    setTerminalSessionTaskPaths,
    editingNowPath,
    turns,
    syncTaskSelectionForTerminalSession,
  } = useTerminalHarness();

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
  });

  const {
    autoCommitEnabled,
    setAutoCommitEnabled,
  } = useAutocommitMode();

  const {
    dictationState,
    toggleDictation,
  } = useDictation();

  // ---- Redux-backed cockpit session state (was useCockpitSessionState + useReviewComments) ----
  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const liveDiffEnabled = useAppSelector(selectLiveDiffEnabled);
  const commentsForLiveSession = useAppSelector(selectCommentsForLiveSession);
  const overallByTurnForLiveSession = useAppSelector((s) => {
    const sid = s.harness.liveTerminalSessionId;
    if (sid === null) return {};
    return s.sessions.byId[sid]?.overallByTurn ?? {};
  });

  const handleSetCockpitDiffSelection = useCallback(
    (selection: CockpitDiffSelection | null) => {
      if (liveTerminalSessionId !== null) {
        dispatch(cockpitDiffSelected({ sessionId: liveTerminalSessionId, selection }));
      }
    },
    [dispatch, liveTerminalSessionId],
  );

  const toggleLiveDiff = useCallback(() => {
    if (liveTerminalSessionId !== null) {
      dispatch(liveDiffToggled(liveTerminalSessionId));
    }
  }, [dispatch, liveTerminalSessionId]);

  const overallForTurn = useCallback(
    (turnId: string | null): string => {
      if (!turnId) return "";
      return overallByTurnForLiveSession[turnId] ?? "";
    },
    [overallByTurnForLiveSession],
  );
  const setOverallForTurn = useCallback(
    (turnId: string | null, body: string) => {
      if (turnId && liveTerminalSessionId !== null) {
        dispatch(overallCommentSet({ sessionId: liveTerminalSessionId, turnId, body }));
      }
    },
    [dispatch, liveTerminalSessionId],
  );

  const addCommentForSession = useCallback(
    (sessionId: number, params: { turnId: string; filePath: string | null; lineStart: number | null; lineEnd: number | null; body: string }) => {
      dispatch(reviewCommentAdded({ sessionId, ...params }));
    },
    [dispatch],
  );

  const updateCommentForSession = useCallback(
    (sessionId: number, id: string, body: string) => {
      dispatch(reviewCommentUpdated({ sessionId, id, body }));
    },
    [dispatch],
  );

  const deleteCommentForSession = useCallback(
    (sessionId: number, id: string) => {
      dispatch(reviewCommentDeleted({ sessionId, id }));
    },
    [dispatch],
  );

  const clearTurnCommentsForSession = useCallback(
    (sessionId: number, turnId: string) => {
      dispatch(turnCommentsCleared({ sessionId, turnId }));
    },
    [dispatch],
  );

  const commentsForSelectedTurn = useCallback(
    (turnId: string | null) => {
      if (!turnId) return [];
      return commentsForLiveSession.filter((c) => c.turnId === turnId);
    },
    [commentsForLiveSession],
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

  // V2.3 — loadWorkspaceFromCurrentDirectory is now a thunk (no callbacks).
  useEffect(() => {
    void loadWorkspaceFromCurrentDirectory();
  }, []);

  // V3.3 — start harness event listener once Tauri is ready (moved from store.ts
  // module level to avoid racing Tauri initialization).
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    startHarnessListener(store.dispatch, store.getState).then((fn) => {
      if (!cancelled) cleanup = fn;
      else fn(); // StrictMode: clean up the duplicate immediately
    });
    return () => { cancelled = true; cleanup?.(); };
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
    activeTabId,
    setActiveTabId,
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
      dispatch(epicToggled(epicId));
    },
    onOpenTask: (task) => {
      const epic = workspace?.epics?.find((e) => e.tasks.some((t) => t.path === task.path));
      dispatch(taskOpened({ epicId: epic?.id ?? "", taskPath: task.path }));
    },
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
    onToggleCockpit: () => {
      // T056 — hybrid: virtual cockpit during harness operation, physical
      // standby when manually opened via button with no active session.
      if (isLiveCockpitOpen) {
        // Close: if physical (in tabs.byId), close it; otherwise activate last physical tab
        dispatch(tabClosed(LIVE_COCKPIT_TAB_ID));
      } else if (hasVirtualCockpit) {
        // Virtual cockpit exists — activate it
        setActiveTabId(LIVE_COCKPIT_TAB_ID);
      } else {
        // No session — open standby physical cockpit tab
        dispatch(openStandbyCockpit());
      }
    },
    onToggleDictation: toggleDictation,
  };

  const editorHandlers: EditorHandlers = {
    onCloseTab: closeTab,
    onSelectTab: setActiveTabId,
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
          <button type="button" className="error-banner-dismiss" onClick={() => dispatch(workspaceErrorSet(null))}>×</button>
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
              onClick={(e) => { e.stopPropagation(); dispatch(sidebarHiddenSet(true)); }}
              title="Hide sidebar"
              aria-label="Hide sidebar"
            >
              ◀
            </button>
          </div>

          <button
            className="sidebar-show-toggle"
            onClick={() => dispatch(sidebarHiddenSet(false))}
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
            markdownModes={markdownModes}
            isWhatsLeftExpanded={isWhatsLeftExpanded}
            setIsWhatsLeftExpanded={setIsWhatsLeftExpanded}
            isCockpitRailExpanded={isCockpitRailExpanded}
            setIsCockpitRailExpanded={setIsCockpitRailExpanded}
            activeCockpitRailPanel={activeCockpitRailPanel}
            setActiveCockpitRailPanel={setActiveCockpitRailPanel}
            cockpitRailWidth={cockpitRailWidth}
            setCockpitRailWidth={(w: number) => dispatch(cockpitRailWidthChanged(w))}
            selectedDiffPath={selectedDiffPath}
            diffOriginalContent={diffOriginalContent}
            diffModifiedContent={diffModifiedContent}
            diffNotice={diffNotice}
            isLoadingDiff={isLoadingDiff}
            workspace={workspace}
            editingNowPath={editingNowPath}
            turns={turns}
            autoCommitEnabled={autoCommitEnabled}
            liveAgentStatus={liveTerminalSessionId !== null ? (sessionStatuses[liveTerminalSessionId] ?? "unknown") : "unknown"}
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
              dispatch(sessionsSessionEnded(sessionId));
              dispatch(sessionEnded({ sessionId }));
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
