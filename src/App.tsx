import { startWindowDragging } from "./services/window";
import { useRef, type MouseEvent, type RefObject } from "react";
import { type TreeApi } from "react-arborist";
import "./App.css";
import { useAppDispatch, useAppSelector } from "./store/hooks";
import type { RootState } from "./store/store";
import { sidebarHiddenSet } from "./store/slices/uiPrefsSlice";
import { selectSidebarHidden } from "./store/selectors/uiPrefsSelectors";
import type { ProjectTreeNode } from "./types";
import { Sidebar } from "./surfaces/Sidebar";
import { EditorArea } from "./surfaces/EditorArea";
import { PiSessionShellProvider } from "./surfaces/PiSessionPanel";
import { DutySessions } from "./app/DutySessions";
import { SessionRestore } from "./app/SessionRestore";
import { NeedsYouNavigation } from "./app/NeedsYouNavigation";
import { EditorKanbanStartFailure } from "./app/EditorKanban";
import { RemoteCiRepairFailureDialog } from "./app/RemoteCiRepairFailureDialog";
import { useEditorKanban } from "./app/hooks/useEditorKanban";
import { WorkspaceSetupWizard } from "./features/onboarding/ui/WorkspaceSetupWizard";
import { hydrateSelectedWorkspace } from "./features/workspace";

import { useFileSearch } from "./features/workspace/hooks/useFileSearch";
import { useWorkspaceAutoRefresh } from "./features/workspace/hooks/useWorkspaceAutoRefresh";
import { useStorageUsage } from "./features/workspace/hooks/useStorageUsage";
import { useAppListeners } from "./hooks/useAppListeners";
import { useGitAutoLoad } from "./features/git/hooks/useGitAutoLoad";
import { useDiffPathSync } from "./features/git/hooks/useDiffPathSync";
import { useFileSearchAutoFocus } from "./features/workspace/hooks/useFileSearchAutoFocus";
import { CreateEntryModal } from "./features/workspace/ui/CreateEntryModal";
import { DeleteEntryModal } from "./features/workspace/ui/DeleteEntryModal";
import { RecentsPickerModal } from "./features/editor/ui/RecentsPickerModal";
import { GlobalErrorBanners } from "./components/GlobalErrorBanners";
import { QuitConfirmation } from "./components/QuitConfirmation";
import { useShellLayout } from "./hooks/useShellLayout";
import { useAppLifecycle } from "./hooks/useAppLifecycle";
import { useDevBridge } from "./hooks/useDevBridge";
import { useCiFailureMonitor } from "./features/monitoring/hooks/useCiFailureMonitor";
import { useRemoteCiMonitor } from "./features/monitoring/hooks/useRemoteCiMonitor";
import { useTaskRetention } from "./app/hooks/useTaskRetention";
import { useClosedTaskPullRequests } from "./features/kanban/hooks/useClosedTaskPullRequests";
import { useTaskSuccessors } from "./features/kanban/events/useTaskSuccessors";
import { useCreatorRequests } from "./features/session-launch/hooks/useCreatorRequests";
import { useStartupGateState } from "./features/onboarding/hooks/useStartupGateState";
import { useStartupWorkspaceDrift } from "./features/preferences/hooks/useStartupWorkspaceDrift";

function App() {
  const dispatch = useAppDispatch();
  const backgroundJobsEnabled = !(
    import.meta.env.DEV && import.meta.env.VITE_PIVAN_MANUAL_DIAGNOSTIC === "1"
  );
  const sidebarHidden = useAppSelector(selectSidebarHidden);

  const sidebarView = useAppSelector((s: RootState) => s.uiPrefs.sidebarView);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const startupGate = useStartupGateState(workspace?.root);
  useStartupWorkspaceDrift(workspace?.root);
  const mainAppAllowed = Boolean(workspace);
  const kanban = useEditorKanban(mainAppAllowed);
  const showStartupReadiness = !workspace;
  const { sidebarWidth, workspaceLayoutRef, startSidebarResize } = useShellLayout();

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
  useStorageUsage();
  useAppListeners();
  useGitAutoLoad();
  useDiffPathSync();
  useFileSearchAutoFocus(isFileSearchVisible, fileSearchInputRef);
  useAppLifecycle();
  useDevBridge(kanban.visible);
  useCiFailureMonitor(backgroundJobsEnabled);
  useRemoteCiMonitor(backgroundJobsEnabled);
  useClosedTaskPullRequests(backgroundJobsEnabled);
  useTaskRetention(backgroundJobsEnabled);
  useTaskSuccessors(backgroundJobsEnabled);
  useCreatorRequests(backgroundJobsEnabled);

  const startWindowDrag = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void startWindowDragging();
  };

  return (
    <PiSessionShellProvider>
      <SessionRestore />
      <DutySessions enabled={backgroundJobsEnabled} />
      <NeedsYouNavigation />
      <div
        className="app-shell"
        style={{
          ["--sidebar-width" as string]: `${sidebarWidth}px`,
        }}
      >
        <GlobalErrorBanners />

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
          }}
        >
          {showStartupReadiness ? (
            <WorkspaceSetupWizard
              onWorkspaceReady={(summary) => {
                void dispatch(hydrateSelectedWorkspace(summary));
              }}
              onStartupReady={startupGate.markReady}
              onContinueAnyway={startupGate.continueAnyway}
              continuedAnyway={startupGate.continuedAnyway}
            />
          ) : null}
          {mainAppAllowed ? (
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

              <EditorArea kanban={kanban} />
            </div>
          ) : null}
        </main>

        <EditorKanbanStartFailure openBoard={kanban.open} />
        <RemoteCiRepairFailureDialog />
        <CreateEntryModal />
        <DeleteEntryModal />
        <RecentsPickerModal />
        <QuitConfirmation />
      </div>
    </PiSessionShellProvider>
  );
}

export default App;
