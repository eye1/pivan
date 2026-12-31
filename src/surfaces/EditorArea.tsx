import { useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectRepairCleanupDefaults } from "../store/selectors/uiPrefsSelectors";
import {
  selectActiveTab,
  selectActiveTabId,
  selectActiveTabEditorViewState,
} from "../features/editor/state/tabsSelectors";
import {
  selectAllReposGitStatus,
  selectHarnessDivergenceIndicator,
  selectSelectedDiffPath,
  selectDiffOriginalContent,
  selectDiffModifiedContent,
  selectIsLoadingDiff,
  selectDiffNotice,
} from "../features/git/state/gitSelectors";
import { openFile, refreshActiveTab } from "../features/editor/commands";
import { joinPath } from "../parsers/path-helpers";
import { tabMarkdownModeChanged } from "../features/editor/state/tabsSlice";
import type { RootState } from "../store/store";
import { GitDiffViewer } from "../features/git/ui/GitDiffViewer";
import { EditorKanbanBoard, EditorKanbanToolbar } from "../app/EditorKanban";
import type { useEditorKanban } from "../app/hooks/useEditorKanban";
import { projectEditorSurface } from "../app/editorSurface";
import {
  useActiveDiffCleanup,
  useEditorAbout,
  useEditorSurfaceNavigation,
} from "../app/hooks/useEditorSurfaceEffects";
import { EmptyState } from "../sharedComponents";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { TabEditorPane } from "../features/editor/ui/TabEditorPane";
import { LogPreview, LogPreviewToolbar } from "../features/editor/ui/LogPreview";
import { KanbanVelocityDialog } from "../features/kanban/ui/KanbanVelocityDialog";
import { AboutDialog } from "../features/preferences/ui/AboutDialog";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import { KeepAwakeButton } from "../features/preferences/ui/KeepAwakeButton";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { appSettingsOpened, appSettingsClosed } from "../store/slices/uiPrefsSlice";
import { HarnessDivergenceIndicator } from "../features/preferences/ui/HarnessDivergenceIndicator";
import { ManualPiSessionDialog } from "../components/ManualPiSessionDialog";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { MemoryIndicator } from "../features/preferences/ui/MemoryIndicator";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { BackgroundTaskStartsIndicator } from "../features/kanban/ui/BackgroundTaskStartsIndicator";
import { WorkspaceCiIndicator } from "../features/monitoring/ui/WorkspaceCiIndicator";
import { openTaskByPath } from "../features/workspace/state/selectionThunks";
import { selectWorkspaceCiMonitorRecord } from "../features/monitoring/state/ciMonitorSelectors";
import {
  selectRemoteCiMonitorInFlight,
  selectRemoteCiMonitorLastError,
  selectRemoteCiMonitorSnapshot,
} from "../features/monitoring/state/remoteCiMonitorSelectors";
import { useEditorPiSessionLaunchActions } from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";

export function EditorArea({ kanban }: { kanban: ReturnType<typeof useEditorKanban> }) {
  const dispatch = useAppDispatch();
  const { visible: showKanbanBoard, open: openKanbanBoard, hide: hideKanbanBoard } = kanban;
  const { showAbout, setShowAbout } = useEditorAbout();
  const [showScheduler, setShowScheduler] = useState(false);
  const appSettingsSection = useAppSelector((s) => s.uiPrefs.appSettingsSection);
  const repairDefaults = useAppSelector(selectRepairCleanupDefaults);
  const showAppSettings = appSettingsSection != null;
  const { openPiSession, canOpenPiSession, tabs: piSessionTabs } = usePiSessionShell();
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);
  const harnessDivergenceIndicator = useAppSelector(selectHarnessDivergenceIndicator);
  const workspaceCiMonitorRecord = useAppSelector(selectWorkspaceCiMonitorRecord);
  const ciMonitorInFlight = useAppSelector((s: RootState) => s.ciMonitor.inFlight);
  const ciMonitorLastSweepAt = useAppSelector((s: RootState) => s.ciMonitor.lastSweepAt);
  const ciMonitorLastError = useAppSelector((s: RootState) => s.ciMonitor.lastError);
  const remoteCiMonitorSnapshot = useAppSelector(selectRemoteCiMonitorSnapshot);
  const remoteCiMonitorInFlight = useAppSelector(selectRemoteCiMonitorInFlight);
  const remoteCiMonitorLastError = useAppSelector(selectRemoteCiMonitorLastError);

  const activeTabId = useAppSelector(selectActiveTabId);
  const activeTab = useAppSelector(selectActiveTab);
  const markdownModes = useAppSelector((s) => s.tabs.markdownModeByTabId);
  const markdownModesByPath = useAppSelector((s) => s.tabs.markdownModeByPath);
  const workspaceRoot = workspaceSummary?.root ?? "";
  const {
    editorEmpty,
    mainSurface,
    breadcrumb,
    activeGitDiffPath,
    markdownMode,
    markdownChoices,
    showRefreshButton,
  } = projectEditorSurface({
    kanbanVisible: showKanbanBoard,
    activeTab,
    activeTabId,
    workspaceRoot,
    markdownModes,
    markdownModesByPath: markdownModesByPath ?? {},
  });
  useActiveDiffCleanup(activeGitDiffPath);

  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
  const diffPreview = useAppSelector((state) => state.git.diffPreview);
  const diffNotice = useAppSelector(selectDiffNotice);
  const isLoadingDiff = useAppSelector(selectIsLoadingDiff);

  const activeTabEditorViewState = useAppSelector(selectActiveTabEditorViewState);

  const piSessionLaunchActions = useEditorPiSessionLaunchActions({
    workspaceRoot,
    allReposGitStatus,
    harnessDivergenceIndicator,
    workspaceCiMonitorRecord,
    ciMonitorInFlight,
    ciMonitorLastSweepAt,
    ciMonitorLastError,
    hideKanbanBoard,
    openPiSession,
    tabs: piSessionTabs,
  });

  const handleNewPiSession = piSessionLaunchActions.newSessionDialog.request;
  const handleHarnessSyncRepairSession = piSessionLaunchActions.harnessSyncRepairDialog.request;
  const handleLocalHarnessCheckRepairSession =
    piSessionLaunchActions.localCheckRepairDialog.request;

  const { openCockpit: handleCockpitOpen, openEditor: handleEditorOpen } =
    useEditorSurfaceNavigation({
      hideKanban: hideKanbanBoard,
      openKanban: openKanbanBoard,
      openNewSession: handleNewPiSession,
    });

  return (
    <section className="panel editor-panel">
      <div className="panel-header editor-tabs">
        {markdownChoices.length > 0 ? (
          <div className="tab-strip">
            {markdownChoices.map((mode) => (
              <button
                key={mode}
                className={markdownMode === mode ? "tab active" : "tab"}
                onClick={() => {
                  if (activeTabId) dispatch(tabMarkdownModeChanged({ tabId: activeTabId, mode }));
                }}
              >
                {mode}
              </button>
            ))}
          </div>
        ) : null}

        <div
          className={`editor-breadcrumb editor-breadcrumb-grow${activeTab?.kind === "built-in" ? " editor-breadcrumb-built-in" : ""}`}
          title={activeTab?.kind === "built-in" ? activeTab.path : undefined}
        >
          <span className="breadcrumb-filename">{breadcrumb.filename}</span>
          {breadcrumb.trail ? <span className="breadcrumb-trail">— {breadcrumb.trail}</span> : null}
        </div>

        {markdownChoices.length > 0 ? (
          <div className="tab-strip">
            <button
              className="tab"
              onClick={() => window.dispatchEvent(new CustomEvent("md-preview-search-open"))}
              title="Find in preview (⌘F)"
            >
              🔍
            </button>
          </div>
        ) : null}

        <div className="editor-toolbar-actions" aria-label="Editor toolbar actions">
          {!showKanbanBoard && activeTab?.kind === "log-preview" && (
            <LogPreviewToolbar tab={activeTab} />
          )}
          {showRefreshButton ? (
            <div className="editor-toolbar-group">
              <button
                className="tab"
                onClick={() => void dispatch(refreshActiveTab())}
                title="Refresh content"
                aria-label="Refresh content"
              >
                ↺
              </button>
            </div>
          ) : null}
          {showRefreshButton ? (
            <span className="editor-toolbar-divider" aria-hidden="true" />
          ) : null}

          <div className="editor-toolbar-group">
            <button
              className="editor-action-btn editor-action-btn--icon-shortcut"
              onClick={handleNewPiSession}
              disabled={!canOpenPiSession}
              title="New AI Session (⌘⇧N)"
              aria-label="New AI Session"
            >
              🤖
              <span className="editor-action-shortcut" aria-hidden="true">
                ⌘⇧N
              </span>
            </button>

            {showKanbanBoard ? (
              <EditorKanbanToolbar
                filterToolbar={kanban.filterToolbar}
                velocityOpen={kanban.velocityOpen}
                onOpenVelocity={() => kanban.setVelocityOpen(true)}
              />
            ) : null}
          </div>

          <span className="editor-toolbar-divider" aria-hidden="true" />

          <div className="editor-toolbar-group">
            <button
              className={`editor-action-btn editor-action-btn--featured${mainSurface === "cockpit" ? " active" : ""}`}
              onClick={handleCockpitOpen}
              title="Open live cockpit (⌘5)"
              aria-label="Open live cockpit"
              aria-pressed={mainSurface === "cockpit"}
            >
              <span className="editor-action-icon" aria-hidden="true">
                ⚙
              </span>
              <span className="editor-action-label">Cockpit</span>
              <span className="editor-action-shortcut" aria-hidden="true">
                ⌘5
              </span>
            </button>

            <button
              className={`editor-action-btn editor-action-btn--featured${showKanbanBoard ? " active" : ""}`}
              onClick={openKanbanBoard}
              title="Open Kanban board (⌘6)"
              aria-label="Open Kanban board"
              aria-pressed={showKanbanBoard}
            >
              <span className="editor-action-icon" aria-hidden="true">
                ▦
              </span>
              <span className="editor-action-label">Kanban</span>
              <span className="editor-action-shortcut" aria-hidden="true">
                ⌘6
              </span>
            </button>

            <button
              className={`editor-action-btn editor-action-btn--featured${mainSurface === "editor" ? " active" : ""}`}
              onClick={handleEditorOpen}
              title="Open Editor (⌘7)"
              aria-label="Open Editor"
              aria-pressed={mainSurface === "editor"}
            >
              <span className="editor-action-icon" aria-hidden="true">
                ▤
              </span>
              <span className="editor-action-label">Editor</span>
              <span className="editor-action-shortcut" aria-hidden="true">
                ⌘7
              </span>
            </button>
          </div>

          <span className="editor-toolbar-divider" aria-hidden="true" />

          <div className="editor-toolbar-group">
            <button
              className={`editor-action-btn${showAppSettings ? " active" : ""}`}
              onClick={() => dispatch(appSettingsOpened("general"))}
              title="App Settings"
              aria-label="App Settings"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              >
                <path d="M2.5 4h11" />
                <path d="M2.5 8h11" />
                <path d="M2.5 12h11" />
                <circle cx="6" cy="4" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="10" cy="8" r="1.4" fill="currentColor" stroke="none" />
                <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
              </svg>
            </button>

            <button
              className={`editor-action-btn${showScheduler ? " active" : ""}`}
              onClick={() => setShowScheduler(true)}
              title="Scheduler"
              aria-label="Scheduler"
              aria-haspopup="dialog"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="8" cy="8" r="6" />
                <path d="M8 4v4h4" />
              </svg>
            </button>

            <button
              className={`editor-action-btn${showAbout ? " active" : ""}`}
              onClick={() => setShowAbout(true)}
              title="About Pivan"
              aria-label="About Pivan"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              >
                <circle cx="8" cy="8" r="6" />
                <circle cx="8" cy="5" r="0.8" fill="currentColor" stroke="none" />
                <path d="M8 7.5v4" />
              </svg>
            </button>
          </div>

          <span className="editor-toolbar-divider" aria-hidden="true" />

          <div className="editor-toolbar-group editor-toolbar-group--status">
            <HarnessDivergenceIndicator onRequestRepairSession={handleHarnessSyncRepairSession} />
            <WorkspaceCiIndicator
              record={workspaceCiMonitorRecord}
              onRequestRepairSession={handleLocalHarnessCheckRepairSession}
            />
            <RemoteCiIndicator
              snapshot={remoteCiMonitorSnapshot}
              inFlight={remoteCiMonitorInFlight}
              lastError={remoteCiMonitorLastError}
              onOpenRepairTask={(taskPath) => {
                hideKanbanBoard();
                void dispatch(openTaskByPath({ taskPath }));
                void dispatch(
                  openFile({ path: joinPath(taskPath, "checklist.md"), source: "task-artifact" }),
                );
              }}
            />
            <BackgroundTaskStartsIndicator />
            <KeepAwakeButton />
            <MemoryIndicator />
          </div>
        </div>
      </div>

      <div className="panel-body editor-surface">
        {showKanbanBoard ? (
          <EditorKanbanBoard
            hideBoard={hideKanbanBoard}
            onFilterToolbarStateChange={kanban.onFilterToolbarStateChange}
          />
        ) : activeTab ? (
          <div key={activeTab.id} className="tab-panel-inner is-active">
            {activeTab.kind === "git-diff" ? (
              <GitDiffViewer
                preview={diffPreview}
                selectedDiffPath={selectedDiffPath}
                originalContent={diffOriginalContent}
                modifiedContent={diffModifiedContent}
                diffNotice={diffNotice}
                isLoadingDiff={isLoadingDiff}
                isActive
              />
            ) : activeTab.kind === "log-preview" ? (
              <LogPreview key={activeTab.lifetime} tab={activeTab} />
            ) : activeTab.kind === "live-cockpit" ? (
              <TaskCockpitPane />
            ) : activeTab.isImage ? (
              <div className="image-preview-surface">
                {activeTab.imageUrl ? (
                  <img className="image-preview" src={activeTab.imageUrl} alt={activeTab.name} />
                ) : (
                  <EmptyState
                    title="Image unavailable"
                    body="The image preview could not be prepared."
                  />
                )}
              </div>
            ) : (
              <TabEditorPane
                tab={activeTab}
                markdownMode={markdownMode}
                viewState={activeTabEditorViewState}
              />
            )}
          </div>
        ) : editorEmpty ? (
          <EmptyState
            title="No file to view"
            body="Open a file from Sidebar Files to edit or view it here."
          />
        ) : (
          <EmptyState
            title="Choose a surface"
            body="Open the Kanban board, cockpit, or a file to continue."
          />
        )}
      </div>

      {kanban.velocityOpen && showKanbanBoard ? (
        <KanbanVelocityDialog
          workspace={workspaceSummary}
          onClose={() => kanban.setVelocityOpen(false)}
        />
      ) : null}
      {showScheduler ? <SchedulerDialog onClose={() => setShowScheduler(false)} /> : null}
      {showAbout ? (
        <AboutDialog
          onClose={() => setShowAbout(false)}
          onTemplateRepair={
            canOpenPiSession ? piSessionLaunchActions.startTemplateRepair : undefined
          }
        />
      ) : null}
      {showAppSettings ? (
        <AppSettingsModal
          initialSection={appSettingsSection ?? "general"}
          onClose={() => dispatch(appSettingsClosed())}
        />
      ) : null}
      {piSessionLaunchActions.newSessionDialog.open ? (
        <NewPiSessionModeDialog
          workspace={workspaceSummary}
          openTabs={piSessionTabs}
          onCancel={piSessionLaunchActions.newSessionDialog.cancel}
          onStart={piSessionLaunchActions.newSessionDialog.start}
        />
      ) : null}
      {piSessionLaunchActions.harnessSyncRepairDialog.open ? (
        <ManualPiSessionDialog
          defaults={repairDefaults}
          title="Start harness sync repair AI session"
          description="Start a guided AI session with bounded harness sync diagnostics. Choose optional model and thinking overrides before the repair prompt is sent."
          startLabel="Start repair session"
          startingLabel="Starting repair…"
          onCancel={piSessionLaunchActions.harnessSyncRepairDialog.cancel}
          onStart={piSessionLaunchActions.harnessSyncRepairDialog.start}
        />
      ) : null}
      {piSessionLaunchActions.localCheckRepairDialog.open ? (
        <ManualPiSessionDialog
          defaults={repairDefaults}
          title="Start local harness Check repair AI session"
          description="Start a guided AI session with the current local harness Check snapshot. Choose optional model and thinking overrides before the repair prompt is sent."
          startLabel="Start repair session"
          startingLabel="Starting repair…"
          onCancel={piSessionLaunchActions.localCheckRepairDialog.cancel}
          onStart={piSessionLaunchActions.localCheckRepairDialog.start}
        />
      ) : null}
    </section>
  );
}
