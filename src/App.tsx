import { getCurrentWindow } from "@tauri-apps/api/window";
import { useRef, type MouseEvent, type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import "./App.css";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import type { RootState } from "./store/store";
import {
  workspaceErrorSet,
  sidebarHiddenSet,
  notificationDismiss,
} from "./store/slices/uiPrefsSlice";
import { selectWorkspaceError, selectSidebarHidden } from "./store/selectors/uiPrefsSelectors";
import type { ProjectTreeNode } from "./types";
import { Sidebar } from "./surfaces/Sidebar";
import { EditorArea } from "./surfaces/EditorArea";
import { PiSessionPanel } from "./surfaces/PiSessionPanel";
import { WorkspaceSetupWizard } from "./components/WorkspaceSetupWizard";
import { loadWorkspaceFromCurrentDirectory } from "./store/thunks/workspaceThunks";

import { useFileSearch } from "./hooks/useFileSearch";
import { useWorkspaceAutoRefresh } from "./hooks/useWorkspaceAutoRefresh";
import { useAppListeners } from "./hooks/useAppListeners";
import { useGitAutoLoad } from "./hooks/useGitAutoLoad";
import { useDiffPathSync } from "./hooks/useDiffPathSync";
import { useFileSearchAutoFocus } from "./hooks/useFileSearchAutoFocus";
import { CreateEntryModal } from "./components/CreateEntryModal";
import { DeleteEntryModal } from "./components/DeleteEntryModal";
import { AiMessagesPickerModal } from "./components/AiMessagesPickerModal";
import { RecentsPickerModal } from "./components/RecentsPickerModal";
import { useShellLayout } from "./hooks/useShellLayout";
import { useAppLifecycle } from "./hooks/useAppLifecycle";
import { useDevBridge } from "./hooks/useDevBridge";
import { useCiFailureMonitor } from "./hooks/useCiFailureMonitor";

function App() {
  const dispatch = useAppDispatch();
  const workspaceError = useAppSelector(selectWorkspaceError);
  const sidebarHidden = useAppSelector(selectSidebarHidden);
  const notifications = useAppSelector((s: RootState) => s.uiPrefs.notifications);

  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const {
    sidebarWidth,
    piPanelHeight,
    workspaceLayoutRef,
    startSidebarResize,
    startPiPanelResize,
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
  useAppLifecycle();
  useDevBridge();
  useCiFailureMonitor();

  const startWindowDrag = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void getCurrentWindow().startDragging();
  };

  // Render

  return (
    <div
      className="app-shell"
      style={{
        ["--sidebar-width" as string]: `${sidebarWidth}px`,
      }}
    >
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

      <div
        className="window-drag-strip"
        data-tauri-drag-region
        aria-hidden="true"
        title="Drag to move the window"
        onMouseDown={startWindowDrag}
      />
      <div
        className="control-area-window-drag-target"
        data-tauri-drag-region
        aria-hidden="true"
        onMouseDown={startWindowDrag}
      />

      <main
        ref={workspaceLayoutRef}
        className="workspace-layout"
        style={{
          ["--sidebar-width" as string]: `${sidebarWidth}px`,
          ["--pi-panel-height" as string]: `${piPanelHeight}px`,
        }}
      >
        {!workspace ? (
          <WorkspaceSetupWizard
            onWorkspaceReady={() => {
              void dispatch(loadWorkspaceFromCurrentDirectory());
            }}
          />
        ) : null}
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
          onMouseDown={startPiPanelResize}
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize Pi session panel"
        />

        <section className="panel bottom-panel">
          <PiSessionPanel />
        </section>
      </main>

      <CreateEntryModal />
      <DeleteEntryModal />
      <RecentsPickerModal />
      <AiMessagesPickerModal />
    </div>
  );
}

export default App;
