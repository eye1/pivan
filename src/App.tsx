import { useEffect, useRef, type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import "@xterm/xterm/css/xterm.css";
import "./App.css";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import type { RootState } from "./store/store";
import {
  workspaceErrorSet,
  sidebarHiddenSet,
  userRecentsPickerShown,
  notificationDismiss,
} from "./store/slices/uiPrefsSlice";
import { selectWorkspaceError, selectSidebarHidden } from "./store/selectors/uiPrefsSelectors";
import type { ProjectTreeNode } from "./types";
import { Sidebar } from "./surfaces/Sidebar";
import { EditorArea } from "./surfaces/EditorArea";
import { TerminalPanel } from "./surfaces/TerminalPanel";

import { useFileSearch } from "./hooks/useFileSearch";
import { useWorkspaceAutoRefresh } from "./hooks/useWorkspaceAutoRefresh";
import { useAppListeners } from "./hooks/useAppListeners";
import { useGitAutoLoad } from "./hooks/useGitAutoLoad";
import { useDiffPathSync } from "./hooks/useDiffPathSync";
import { useFileSearchAutoFocus } from "./hooks/useFileSearchAutoFocus";
import { CreateEntryModal } from "./components/CreateEntryModal";
import { DeleteEntryModal } from "./components/DeleteEntryModal";
import { RecentsPickerModal } from "./components/RecentsPickerModal";
import { useShellLayout } from "./hooks/useShellLayout";

function App() {
  const dispatch = useAppDispatch();
  const workspaceError = useAppSelector(selectWorkspaceError);
  const sidebarHidden = useAppSelector(selectSidebarHidden);
  const notifications = useAppSelector((s: RootState) => s.uiPrefs.notifications);

  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const {
    sidebarWidth,
    terminalHeight,
    workspaceLayoutRef,
    startSidebarResize,
    startTerminalResize,
  } = useShellLayout();

  const projectTreeRef = useRef<TreeApi<ProjectTreeNode> | null>(null);
  const fileSearchInputRef = useRef<HTMLInputElement | null>(null);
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

  useWorkspaceAutoRefresh();
  useAppListeners();
  useGitAutoLoad();
  useDiffPathSync();
  useFileSearchAutoFocus(isFileSearchVisible, fileSearchInputRef);

  // T083 — Cmd+E shortcut for recents picker (capture phase so it works with terminal focused)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "e") {
        e.preventDefault();
        e.stopPropagation();
        dispatch(userRecentsPickerShown());
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [dispatch]);

  // Render

  return (
    <div className="app-shell">
      {workspaceError ? (
        <div className="error-banner">
          <span className="error-banner-message">{workspaceError}</span>
          <button
            type="button"
            className="error-banner-dismiss"
            onClick={() => dispatch(workspaceErrorSet(null))}
          >
            ×
          </button>
        </div>
      ) : null}
      {notifications.map((n) => (
        <div key={n.id} className={`notification-banner ${n.type}`}>
          <span className="notification-banner-message">{n.message}</span>
          <button
            type="button"
            className="notification-banner-dismiss"
            onClick={() => dispatch(notificationDismiss(n.id))}
          >
            ×
          </button>
        </div>
      ))}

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
            isFileSearchVisible={isFileSearchVisible}
            setIsFileSearchVisible={setIsFileSearchVisible}
            fileSearchQuery={fileSearchQuery}
            setFileSearchQuery={setFileSearchQuery}
            fileSearchResults={fileSearchResults}
            isSearchingFiles={isSearchingFiles}
            projectTreeRef={projectTreeRef as RefObject<TreeApi<ProjectTreeNode> | null>}
            fileSearchInputRef={fileSearchInputRef as RefObject<HTMLInputElement | null>}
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
              onClick={(e) => {
                e.stopPropagation();
                dispatch(sidebarHiddenSet(true));
              }}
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

          <EditorArea />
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

      <CreateEntryModal />
      <DeleteEntryModal />
      <RecentsPickerModal />
    </div>
  );
}

export default App;
