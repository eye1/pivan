import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import "@xterm/xterm/css/xterm.css";
import "./App.css";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import type { RootState } from "./store/store";
import { workspaceErrorSet, sidebarHiddenSet, sidebarWidthChanged, terminalHeightChanged } from "./store/slices/uiPrefsSlice";
import { selectSelectedEpicId, selectSelectedTaskPath, selectBrowsedTaskPath } from "./store/selectors/selectionSelectors";
import { selectWorkspaceError, selectSidebarHidden } from "./store/selectors/uiPrefsSelectors";
import { selectVisibleTabs } from "./store/selectors/tabsSelectors";
import type { ProjectTreeNode } from "./types";
import { Sidebar } from "./surfaces/Sidebar";
import { EditorArea } from "./surfaces/EditorArea";
import { TerminalPanel } from "./surfaces/TerminalPanel";
import { useFileSearch } from "./hooks/useFileSearch";
import { useDictation } from "./hooks/useDictation";
import { usePanelResize } from "./hooks/usePanelResize";
import { useFileEntryActions } from "./hooks/useFileEntryActions";

import { store } from "./store/store";
import { startHarnessListener } from "./store/harnessListener";
import { startFileWatcherListener } from "./store/fileWatcherListener";

// Thunks — for lifecycle effects that were previously behind facade hooks
import { loadGitStatus, loadDiff } from "./store/thunks/gitThunks";
import { openFile } from "./store/thunks/tabsThunks";
import {
  loadWorkspaceFromCurrentDirectory,
  refreshWorkspaceSummary,
  ensureDirectoryLoaded,
} from "./store/thunks/workspaceThunks";
import {
  tabActivated,
} from "./store/slices/tabsSlice";
import {
  gitDiffPathSelected,
  gitDiffNoticeSet,
} from "./store/slices/gitSlice";

function App() {
  const dispatch = useAppDispatch();
  const workspaceError = useAppSelector(selectWorkspaceError);
  const sidebarHidden = useAppSelector(selectSidebarHidden);

  // uiPrefs — direct selectors (was useUiPreferences facade hook)
  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const sidebarWidth = useAppSelector((s: RootState) => s.uiPrefs.sidebarWidth);
  const terminalHeight = useAppSelector((s: RootState) => s.uiPrefs.terminalHeight);

  // workspace — direct selectors (was useWorkspaceTree facade hook)
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const expandedPaths = useAppSelector((s: RootState) => s.workspace.expandedPaths);

  const openTabsList = useAppSelector(selectVisibleTabs);
  const activeTabId = useAppSelector((s: RootState) => s.tabs.activeTabId);
  const activeTab = useAppSelector((s: RootState) => {
    const id = s.tabs.activeTabId;
    return id ? s.tabs.byId[id] : undefined;
  });

  // git — direct selectors (was useGitDiff facade hook)
  const gitStatus = useAppSelector((s: RootState) => s.git.gitStatus);
  const selectedDiffPath = useAppSelector((s: RootState) => s.git.selectedDiffPath);

  // selection
  const selectedEpicId = useAppSelector(selectSelectedEpicId);
  const selectedTaskPath = useAppSelector(selectSelectedTaskPath);
  const browsedTaskPath = useAppSelector(selectBrowsedTaskPath);

  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const workspaceLayoutRef = useRef<HTMLElement | null>(null);
  const projectTreeRef = useRef<TreeApi<ProjectTreeNode> | null>(null);
  const fileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const lastWorkspaceRefreshAtRef = useRef<number>(0);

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

  const {
    dictationState,
    toggleDictation,
  } = useDictation();

  const gitContextPath = useMemo(() => {
    if (activeTab?.kind === "project-file") {
      return activeTab.path;
    }
    return workspace?.root ?? null;
  }, [activeTab, workspace]);

  // Lifecycle

  useEffect(() => {
    void dispatch(loadWorkspaceFromCurrentDirectory());
  }, []);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    startHarnessListener(store.dispatch, store.getState).then((fn) => {
      if (!cancelled) cleanup = fn;
      else fn();
    });
    return () => { cancelled = true; cleanup?.(); };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    startFileWatcherListener(store.dispatch, store.getState).then((fn) => {
      if (!cancelled) cleanup = fn;
      else fn();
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
      void dispatch(refreshWorkspaceSummary());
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
    void dispatch(loadGitStatus(gitContextPath));
  }, [workspace, gitContextPath]);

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
        dispatch(gitDiffPathSelected(activeTab.path));
      }
      void dispatch(loadDiff({ path: activeTab.path, openTabs: openTabsList }));
      return;
    }
    if (!selectedDiffPath) {
      dispatch(gitDiffNoticeSet(null));
    }
  }, [activeTab?.kind, activeTab?.path, selectedDiffPath, openTabsList, gitStatus]);

  const { startSidebarResize, startTerminalResize } = usePanelResize(
    workspaceLayoutRef,
    sidebarWidth,
    (w: number) => dispatch(sidebarWidthChanged(w)),
    terminalHeight,
    (h: number) => dispatch(terminalHeightChanged(h)),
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
    setActiveTabId: (id: string | null) => dispatch(tabActivated(id)),
    selectedDiffPath,
    setSelectedDiffPath: (p: string | null) => dispatch(gitDiffPathSelected(p)),
    ensureDirectoryLoaded: (path: string, force?: boolean, silent?: boolean) =>
      dispatch(ensureDirectoryLoaded({ path, forceRefresh: force, silent })),
    setExpandedPaths: (action) => {
      const resolved = typeof action === "function" ? action(expandedPaths) : action;
      // expandedPathsSet dispatch handled by workspace slice
      dispatch({ type: "workspace/expandedPathsSet", payload: resolved });
    },
    projectTreeRef,
    openFile: async (path: string, source) => { await dispatch(openFile({ path, source })); },
  });

  const sidebarHandlers = {
    onCreateDirectory: createDirectoryInProjectTree,
    onCreateMarkdownFile: (parentPath: string) => createFileInProjectTree(parentPath, "md"),
    onCreateTextFile: (parentPath: string) => createFileInProjectTree(parentPath, "txt"),
    onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") => setDeleteEntryRequest({ parentPath, targetPath, kind }),
    onToggleDictation: toggleDictation,
  };

  // Render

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
            isDictationListening={dictationState.kind === "listening"}
            isFileSearchVisible={isFileSearchVisible}
            setIsFileSearchVisible={setIsFileSearchVisible}
            fileSearchQuery={fileSearchQuery}
            setFileSearchQuery={setFileSearchQuery}
            fileSearchResults={fileSearchResults}
            isSearchingFiles={isSearchingFiles}
            projectTreeRef={projectTreeRef as RefObject<TreeApi<ProjectTreeNode> | null>}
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
            isWhatsLeftExpanded={isWhatsLeftExpanded}
            setIsWhatsLeftExpanded={setIsWhatsLeftExpanded}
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
          <TerminalPanel />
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
