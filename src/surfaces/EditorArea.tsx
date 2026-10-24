import { useMemo, useCallback, useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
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
import { refreshActiveTab, userOpenCockpit, userOpenEditor } from "../features/editor/commands";
import { EDITOR_EMPTY_TAB_ID } from "../shared/editorTabs";
import { requestHarnessGitCleanup } from "../features/git/state/explicitCleanup";
import { tabMarkdownModeChanged, agentDiffTabUpdated } from "../features/editor/state/tabsSlice";
import type { RootState } from "../store/store";
import type { MarkdownMode, OpenTab } from "../shared/editorTabs";
import { AgentDiffViewer } from "../features/editor/ui/AgentDiffViewer";
import { GitDiffViewer } from "../features/git/ui/GitDiffViewer";
import { EditorKanbanBoard, EditorKanbanToolbar } from "../app/EditorKanban";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { EmptyState } from "../sharedComponents";
import { resolveTabMarkdownMode } from "../features/editor/domain/tabView";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { usePiSessionShell } from "../features/session-launch/hooks/usePiSessionShell";
import { TabEditorPane } from "../features/editor/ui/TabEditorPane";
import { LogPreview, LogPreviewToolbar } from "../features/editor/ui/LogPreview";
import { KanbanVelocityDialog } from "../features/kanban/ui/KanbanVelocityDialog";
import { AboutDialog } from "../features/preferences/ui/AboutDialog";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { appSettingsOpened, appSettingsClosed } from "../store/slices/uiPrefsSlice";
import { selectMemoryIndicatorVisible } from "../store/selectors/uiPrefsSelectors";
import { HarnessDivergenceIndicator } from "../features/preferences/ui/HarnessDivergenceIndicator";
import { ManualPiSessionDialog } from "../components/ManualPiSessionDialog";
import { NewPiSessionModeDialog } from "../features/session-launch/ui/NewPiSessionModeDialog";
import { ArtifactBackupIndicator } from "../features/preferences/ui/ArtifactBackupIndicator";
import { useArtifactBackupStatus } from "../features/preferences/hooks/useArtifactBackupStatus";
import { MemoryIndicator } from "../features/preferences/ui/MemoryIndicator";
import { NetworkAvailabilityIndicator } from "../features/monitoring/ui/NetworkAvailabilityIndicator";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { WorkspaceCiIndicator } from "../features/monitoring/ui/WorkspaceCiIndicator";
import { selectWorkspaceCiMonitorRecord } from "../features/monitoring/state/ciMonitorSelectors";
import {
  selectRemoteCiMonitorInFlight,
  selectRemoteCiMonitorLastError,
  selectRemoteCiMonitorSnapshot,
} from "../features/monitoring/state/remoteCiMonitorSelectors";
import { onShowAbout } from "../services/about";
import { useEditorPiSessionLaunchActions } from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";
import { useCockpitOptimizationToolbarAction } from "../features/cockpit/hooks/useCockpitOptimizationToolbarAction";

import { useNetworkAvailabilityRecovery } from "../features/monitoring/hooks/useNetworkAvailabilityRecovery";
import { DIFF_EDIT_WINDOW_SIZE } from "../shared/editWindow";

function selectedMainSurface(kanbanVisible: boolean, tab: OpenTab | null, activeId: string | null) {
  if (kanbanVisible) return "kanban";
  if (tab?.kind === "live-cockpit") return "cockpit";
  if (
    activeId === EDITOR_EMPTY_TAB_ID ||
    tab?.kind === "project-file" ||
    tab?.kind === "task-artifact" ||
    tab?.kind === "log-preview"
  )
    return "editor";
  return null;
}

export function EditorArea() {
  const dispatch = useAppDispatch();
  useNetworkAvailabilityRecovery();
  useArtifactBackupStatus();
  const kanban = useEditorKanban();
  const { visible: showKanbanBoard, open: openKanbanBoard, hide: hideKanbanBoard } = kanban;
  const [showAbout, setShowAbout] = useState(false);
  const [showScheduler, setShowScheduler] = useState(false);
  const appSettingsSection = useAppSelector((s) => s.uiPrefs.appSettingsSection);
  const showAppSettings = appSettingsSection != null;
  const memoryIndicatorVisible = useAppSelector(selectMemoryIndicatorVisible);
  const {
    openPiSession,
    canOpenPiSession,
    tabs: piSessionTabs,
    selectPiSession,
  } = usePiSessionShell();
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

  // Tabs — from Redux
  const activeTabId = useAppSelector(selectActiveTabId);
  const activeTab = useAppSelector(selectActiveTab);
  const editorEmpty = activeTabId === EDITOR_EMPTY_TAB_ID;
  const mainSurface = selectedMainSurface(showKanbanBoard, activeTab, activeTabId);

  const markdownModes = useAppSelector((s: RootState) => s.tabs.markdownModeByTabId);
  const markdownModesByPath = useAppSelector((s: RootState) => s.tabs.markdownModeByPath ?? {});

  // Git diff
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
  const diffPreview = useAppSelector((state) => state.git.diffPreview);
  const diffNotice = useAppSelector(selectDiffNotice);
  const isLoadingDiff = useAppSelector(selectIsLoadingDiff);
  const activeGitDiffPath = activeTab?.kind === "git-diff" ? activeTab.path : null;

  useEffect(() => {
    if (!activeGitDiffPath) return;
    requestHarnessGitCleanup(dispatch, activeGitDiffPath, { bypassCooldown: true });
  }, [dispatch, activeGitDiffPath]);

  const handleRefreshTab = useCallback(() => {
    if (!activeTab?.isMarkdown || activeTab.kind === "live-cockpit") return;
    dispatch(refreshActiveTab());
  }, [dispatch, activeTab]);

  const markdownMode: MarkdownMode = useMemo(() => {
    if (showKanbanBoard) return "preview";
    if (!activeTab) return "preview";
    if (
      activeTab.isReadOnly ||
      activeTab.kind === "live-cockpit" ||
      activeTab.kind === "agent-diff"
    )
      return "preview";
    return resolveTabMarkdownMode(activeTab, markdownModes, markdownModesByPath);
  }, [showKanbanBoard, activeTab, markdownModes, markdownModesByPath]);

  // T083 — breadcrumb: filename from tab name, trail is workspace-relative directory path
  const workspaceRoot = useAppSelector((s: RootState) => s.workspace.summary?.root ?? "");
  const breadcrumb = useMemo(() => {
    if (showKanbanBoard) return { filename: "Kanban board", trail: "" };
    if (!activeTab || activeTab.kind === "live-cockpit") return null;
    const path = activeTab.path;
    const filename = activeTab.name;
    // Strip workspace root prefix to get relative path
    const relPath =
      workspaceRoot && path.startsWith(workspaceRoot)
        ? path.slice(workspaceRoot.length).replace(/^\//, "")
        : path;
    const parts = relPath.split("/");
    // Trail = everything except the filename
    const trail = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
    return { filename, trail };
  }, [showKanbanBoard, activeTab, workspaceRoot]);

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
    selectPiSession,
  });

  const handleNewPiSession = piSessionLaunchActions.newSessionDialog.request;
  const requestBackupHelp = piSessionLaunchActions.backupHelpDialog.request;
  const handleHarnessSyncRepairSession = piSessionLaunchActions.harnessSyncRepairDialog.request;
  const handleLocalHarnessCheckRepairSession =
    piSessionLaunchActions.localCheckRepairDialog.request;
  const cockpitOptimizationAction = useCockpitOptimizationToolbarAction({
    canOpenPiSession,
    isLiveCockpitSurfaceVisible: mainSurface === "cockpit",
    openPiSession,
  });

  useEffect(() => {
    const openAbout = () => setShowAbout(true);
    const unlistenPromise = onShowAbout(openAbout);
    window.addEventListener("pivan-dev-bridge-open-about", openAbout);
    return () => {
      window.removeEventListener("pivan-dev-bridge-open-about", openAbout);
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, []);

  const handleCockpitOpen = useCallback(() => {
    hideKanbanBoard();
    dispatch(userOpenCockpit());
  }, [dispatch, hideKanbanBoard]);

  const handleEditorOpen = useCallback(() => {
    hideKanbanBoard();
    dispatch(userOpenEditor());
  }, [dispatch, hideKanbanBoard]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isCommandOnly = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (isCommandOnly && event.key === "7") {
        event.preventDefault();
        event.stopPropagation();
        handleEditorOpen();
        return;
      }
      if (isCommandOnly && event.key === "6") {
        event.preventDefault();
        event.stopPropagation();
        openKanbanBoard();
        return;
      }
      if (isCommandOnly && event.key === "5") {
        event.preventDefault();
        event.stopPropagation();
        handleCockpitOpen();
        return;
      }
      if (
        event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        event.shiftKey &&
        event.key.toLowerCase() === "n"
      ) {
        event.preventDefault();
        event.stopPropagation();
        handleNewPiSession();
        return;
      }
    };
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [handleCockpitOpen, handleEditorOpen, handleNewPiSession, openKanbanBoard]);

  const showRefreshButton =
    !showKanbanBoard && Boolean(activeTab?.isMarkdown && activeTab.kind !== "live-cockpit");

  return (
    <section className="panel editor-panel">
      <div className="panel-header editor-tabs">
        {/* T083 — breadcrumb + actions (no tab strip) */}
        {/* Markdown mode buttons first (left), so right-side controls stay fixed */}
        {!showKanbanBoard && activeTab?.isMarkdown && activeTab.kind !== "live-cockpit" ? (
          <div className="tab-strip">
            {(activeTab.isReadOnly
              ? (["preview"] as MarkdownMode[])
              : (["source", "preview"] as MarkdownMode[])
            ).map((mode) => (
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

        <div className="editor-breadcrumb editor-breadcrumb-grow">
          {breadcrumb ? (
            <>
              <span className="breadcrumb-filename">{breadcrumb.filename}</span>
              {breadcrumb.trail ? (
                <span className="breadcrumb-trail">— {breadcrumb.trail}</span>
              ) : null}
            </>
          ) : activeTab?.kind === "live-cockpit" ? (
            <span className="breadcrumb-filename">Cockpit</span>
          ) : activeTab ? (
            <span className="breadcrumb-filename">{activeTab.name}</span>
          ) : (
            <span className="breadcrumb-filename">
              {editorEmpty ? "Editor" : "No surface selected"}
            </span>
          )}
        </div>

        {!showKanbanBoard && activeTab?.isMarkdown && activeTab.kind !== "live-cockpit" ? (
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
              <button className="tab" onClick={handleRefreshTab} title="Refresh content">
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

            {cockpitOptimizationAction.visible ? (
              <button
                type="button"
                className="editor-action-btn"
                onClick={cockpitOptimizationAction.onAnalyze}
                disabled={cockpitOptimizationAction.disabled}
                title={cockpitOptimizationAction.title}
                aria-label={cockpitOptimizationAction.ariaLabel}
              >
                <span aria-hidden="true">🔧</span>
              </button>
            ) : null}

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
            {/* Cockpit open */}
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

            {/* Kanban board toggle */}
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
            {/* App settings */}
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

            {/* About */}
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
            <NetworkAvailabilityIndicator />
            <WorkspaceCiIndicator
              record={workspaceCiMonitorRecord}
              onRequestRepairSession={handleLocalHarnessCheckRepairSession}
            />
            <RemoteCiIndicator
              snapshot={remoteCiMonitorSnapshot}
              inFlight={remoteCiMonitorInFlight}
              lastError={remoteCiMonitorLastError}
            />
            <ArtifactBackupIndicator />
            <MemoryIndicator visible={memoryIndicatorVisible} />
          </div>
        </div>
      </div>

      <div className="panel-body editor-surface">
        {showKanbanBoard ? (
          <EditorKanbanBoard
            hideBoard={hideKanbanBoard}
            onRemoteCiRepair={piSessionLaunchActions.startRemoteCiRepair}
            onFilterToolbarStateChange={kanban.onFilterToolbarStateChange}
            onReviewProposal={piSessionLaunchActions.reviewTaskProposal}
            openProposalReviewTaskPaths={piSessionLaunchActions.openProposalReviewTaskPaths}
          />
        ) : activeTab ? (
          <div key={activeTab.id} className="tab-panel-inner is-active">
            {activeTab.kind === "agent-diff" ? (
              <AgentDiffViewer
                tab={activeTab}
                isActive
                onSelectEdit={(idx) =>
                  dispatch(
                    agentDiffTabUpdated({
                      tabId: activeTab.id,
                      patch: { agentDiffSelectedIndex: idx },
                    }),
                  )
                }
                onShiftWindow={(delta) => {
                  const edits = activeTab.agentDiffEdits;
                  const current = activeTab.agentDiffWindowStart;
                  const next = Math.max(
                    0,
                    Math.min(edits.length - DIFF_EDIT_WINDOW_SIZE, current + delta),
                  );
                  dispatch(
                    agentDiffTabUpdated({
                      tabId: activeTab.id,
                      patch: { agentDiffWindowStart: next },
                    }),
                  );
                }}
              />
            ) : activeTab.kind === "git-diff" ? (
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
      {showAbout ? <AboutDialog onClose={() => setShowAbout(false)} /> : null}
      {showAppSettings ? (
        <AppSettingsModal
          initialSection={appSettingsSection ?? "general"}
          onRequestBackupHelp={() => {
            requestBackupHelp();
            dispatch(appSettingsClosed());
          }}
          onClose={() => dispatch(appSettingsClosed())}
        />
      ) : null}
      {piSessionLaunchActions.newSessionDialog.open ? (
        <NewPiSessionModeDialog
          workspace={workspaceSummary}
          onCancel={piSessionLaunchActions.newSessionDialog.cancel}
          onStart={piSessionLaunchActions.newSessionDialog.start}
        />
      ) : null}
      {piSessionLaunchActions.backupHelpDialog.open ? (
        <ManualPiSessionDialog
          title="Start backup setup AI session"
          description="Optional Drive-first setup or troubleshooting with a bounded backup snapshot. Normal model costs apply; scheduled uploads never use AI. Authentication stays in your local terminal/browser, never in chat. No upload or automation enablement is authorized by starting this session."
          startLabel="Start backup help"
          onCancel={piSessionLaunchActions.backupHelpDialog.cancel}
          onStart={piSessionLaunchActions.backupHelpDialog.start}
        />
      ) : null}
      {piSessionLaunchActions.harnessSyncRepairDialog.open ? (
        <ManualPiSessionDialog
          title="Start harness sync repair AI session"
          description="Start a guided AI session with bounded harness sync diagnostics. Choose optional model and thinking overrides before the repair prompt is sent."
          overridesHelp="Overrides apply only to this repair session before the predefined diagnostics prompt. App Settings defaults still apply when unset."
          startLabel="Start repair session"
          startingLabel="Starting repair…"
          onCancel={piSessionLaunchActions.harnessSyncRepairDialog.cancel}
          onStart={piSessionLaunchActions.harnessSyncRepairDialog.start}
        />
      ) : null}
      {piSessionLaunchActions.localCheckRepairDialog.open ? (
        <ManualPiSessionDialog
          title="Start local harness Check repair AI session"
          description="Start a guided AI session with the current local harness Check snapshot. Choose optional model and thinking overrides before the repair prompt is sent."
          overridesHelp="Overrides apply only to this repair session before the predefined local Check diagnostics prompt. App Settings defaults still apply when unset."
          startLabel="Start repair session"
          startingLabel="Starting repair…"
          onCancel={piSessionLaunchActions.localCheckRepairDialog.cancel}
          onStart={piSessionLaunchActions.localCheckRepairDialog.start}
        />
      ) : null}
    </section>
  );
}
