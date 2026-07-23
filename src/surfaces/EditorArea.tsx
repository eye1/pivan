import { useMemo, useCallback, useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  selectActiveTab,
  selectActiveTabId,
  selectActiveTabEditorViewState,
  selectTabActivationRequestId,
} from "../store/selectors/tabsSelectors";
import {
  selectAllReposGitStatus,
  selectHarnessDivergenceIndicator,
  selectSelectedDiffPath,
  selectDiffOriginalContent,
  selectDiffModifiedContent,
  selectIsLoadingDiff,
  selectDiffNotice,
} from "../store/selectors/gitSelectors";
import {
  openTaskArtifactForTask,
  refreshActiveTab,
  userOpenCockpit,
} from "../store/thunks/tabsThunks";
import { requestHarnessGitCleanup } from "../store/harnessGitCleanupScheduler";
import {
  tabMarkdownModeChanged,
  agentDiffTabUpdated,
  userTabActivated,
} from "../store/slices/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
} from "../store/slices/uiPrefsSlice";
import { useDictation } from "../hooks/useDictation";
import type { RootState } from "../store/store";
import type {
  AgentDiffTab,
  EditRecord,
  KanbanRemoteCiRequest,
  MarkdownMode,
  TaskSummary,
} from "../types";
import type { KanbanTransitionRequest } from "../lib/kanbanTransition";
import type { KanbanStartHitlGates, KanbanStartSessionOverrides } from "../lib/kanbanScheduler";
import { EmptyState } from "../sharedComponents";
import { resolveTabMarkdownMode } from "../lib/editor";
import { TaskCockpitPane } from "./TaskCockpitPane";
import { usePiSessionShell } from "../hooks/usePiSessionShell";
import { TabEditorPane } from "./TabEditorPane";
import { KanbanBoardPane, type KanbanFilterToolbarState } from "../components/KanbanBoardPane";
import { KanbanVelocityDialog } from "../components/kanban/KanbanVelocityDialog";
import { AboutDialog } from "../components/AboutDialog";
import { AppSettingsModal } from "../components/AppSettingsModal";
import { HarnessDivergenceIndicator } from "../components/HarnessDivergenceIndicator";
import { ManualPiSessionDialog } from "../components/ManualPiSessionDialog";
import {
  NewPiSessionModeDialog,
  type NewPiSessionModeDialogStart,
} from "../components/NewPiSessionModeDialog";
import { MemoryIndicator } from "../components/MemoryIndicator";
import { NetworkAvailabilityIndicator } from "../components/NetworkAvailabilityIndicator";
import { ReadOnlyDiffViewer } from "../components/ReadOnlyDiffViewer";
import { RemoteCiIndicator } from "../components/RemoteCiIndicator";
import { WorkspaceCiIndicator } from "../components/WorkspaceCiIndicator";
import { relativeTime } from "../utils";
import { openTaskByPath } from "../store/thunks/selectionThunks";
import {
  applyKanbanTransition,
  resumeKanbanSchedulerDispatcher,
  startKanbanSchedulerDispatcher,
} from "../store/thunks/kanbanThunks";
import { selectActivePiRpcCockpitSessionIds } from "../store/selectors/harnessSelectors";
import { selectHighlightedTaskPath } from "../store/selectors/selectionSelectors";
import {
  selectCiMonitorRecordsByTaskPath,
  selectWorkspaceCiMonitorRecord,
} from "../store/selectors/ciMonitorSelectors";
import {
  selectRemoteCiMonitorInFlight,
  selectRemoteCiMonitorLastError,
  selectRemoteCiMonitorSnapshot,
} from "../store/selectors/remoteCiMonitorSelectors";
import { onShowAbout } from "../services/about";
import { startGuidedCreateTaskSession } from "../store/thunks/guidedTaskCreationThunks";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";
import {
  buildEpicAssistantPiSessionLabel,
  buildEpicAssistantPiSessionName,
} from "../lib/newPiSessionModes";
import { buildWorkspaceEpicAssistantPrompt } from "../promptTemplates/epicAssistantPrompt";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../promptTemplates/harnessSyncRepairPrompt";
import { buildWorkspaceLocalHarnessCheckRepairPrompt } from "../promptTemplates/localHarnessCheckRepairPrompt";
import { buildRemoteCiRepairPrompt } from "../promptTemplates/remoteCiRepairPrompt";

import { useEditWindow } from "../hooks/useEditWindow";
import { useNetworkAvailabilityRecovery } from "../hooks/useNetworkAvailabilityRecovery";
import { canShowAllEdits, DIFF_EDIT_WINDOW_SIZE } from "../lib/cockpit";
import { inferLanguage } from "../parsers";
import { LIVE_COCKPIT_TAB_ID } from "../types";

function AgentDiffViewer({
  tab,
  isActive,
  onSelectEdit,
  onShiftWindow,
}: {
  tab: AgentDiffTab;
  isActive: boolean;
  onSelectEdit: (idx: number | "total") => void;
  onShiftWindow: (delta: number) => void;
}) {
  const edits: EditRecord[] = tab.agentDiffEdits;
  const selectedEditIndex = tab.agentDiffSelectedIndex;
  const windowStart = tab.agentDiffWindowStart;
  const canShowTotalDiff = canShowAllEdits(edits);
  const { visibleEdits, olderCount, newerCount, original, modified } = useEditWindow(
    edits,
    selectedEditIndex,
    windowStart,
    { allowTotal: canShowTotalDiff },
  );
  const effectiveSelectedEditIndex =
    !canShowTotalDiff && selectedEditIndex === "total" ? edits.length - 1 : selectedEditIndex;
  const selectedEdit: EditRecord | undefined =
    effectiveSelectedEditIndex === "total"
      ? edits[edits.length - 1]
      : typeof effectiveSelectedEditIndex === "number"
        ? edits[effectiveSelectedEditIndex]
        : undefined;
  const usePiToolHunkDiff = selectedEdit?.source === "pi-rpc-tool-result-diff";

  if (!isActive) {
    return <div className="agent-diff-viewer agent-diff-viewer--inactive" />;
  }

  return (
    <div className="agent-diff-viewer">
      <div className="agent-diff-edit-tabs">
        {olderCount > 0 && (
          <button
            className="agent-diff-overflow"
            onClick={() => onShiftWindow(-DIFF_EDIT_WINDOW_SIZE)}
          >
            ◄ +{olderCount} older
          </button>
        )}
        {visibleEdits.map((e, i) => {
          const absIdx = windowStart + i;
          return (
            <button
              key={absIdx}
              className={`agent-diff-edit-tab${selectedEditIndex === absIdx ? " active" : ""}`}
              onClick={() => onSelectEdit(absIdx)}
            >
              edit {absIdx + 1} · {relativeTime(e.ts)}
            </button>
          );
        })}
        {newerCount > 0 && (
          <button
            className="agent-diff-overflow"
            onClick={() => onShiftWindow(DIFF_EDIT_WINDOW_SIZE)}
          >
            +{newerCount} newer ►
          </button>
        )}
        {edits.length > 1 && canShowTotalDiff && (
          <button
            className={`agent-diff-edit-tab total${selectedEditIndex === "total" ? " active" : ""}`}
            onClick={() => onSelectEdit("total")}
          >
            All edits
          </button>
        )}
      </div>
      <div className="editor-pane diff-editor-pane">
        <ReadOnlyDiffViewer
          key={`agent-diff:${tab.id}:${String(effectiveSelectedEditIndex)}`}
          original={original}
          modified={modified}
          splitView
          className={usePiToolHunkDiff ? "pi-tool-diff-agent" : undefined}
          testId={usePiToolHunkDiff ? "pi-tool-diff-agent" : "agent-read-only-diff-viewer"}
          hunkDiffPayload={
            usePiToolHunkDiff && selectedEdit
              ? {
                  before: selectedEdit.before,
                  after: selectedEdit.after,
                  source: selectedEdit.source,
                  toolCallId: selectedEdit.toolCallId,
                  toolName: selectedEdit.toolName,
                  hunks: selectedEdit.hunks ?? [],
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}

function DiffViewerPane({
  selectedDiffPath,
  originalContent,
  modifiedContent,
  diffNotice,
  isLoadingDiff,
  isActive,
}: {
  selectedDiffPath: string | null;
  originalContent: string | null;
  modifiedContent: string | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
  isActive: boolean;
}) {
  const selectedDiffLanguage = selectedDiffPath ? inferLanguage(selectedDiffPath) : "plaintext";

  if (!isActive) {
    return <div className="diff-viewer-pane diff-viewer-pane--inactive" />;
  }

  return isLoadingDiff ? (
    <EmptyState title="Loading diff" body="Preparing HEAD vs working-tree comparison…" />
  ) : selectedDiffPath ? (
    <div className="diff-viewer-pane">
      {diffNotice ? (
        <div className="diff-meta-row">
          <span className="muted-note">{diffNotice}</span>
        </div>
      ) : null}
      <div className="editor-pane diff-editor-pane">
        <ReadOnlyDiffViewer
          key={`git-diff:${selectedDiffPath}`}
          original={originalContent ?? ""}
          modified={modifiedContent ?? ""}
          splitView={false}
          testId="git-read-only-diff-viewer"
          enableSyntaxHighlight
          syntaxHighlightLanguage={selectedDiffLanguage}
        />
      </div>
    </div>
  ) : (
    <EmptyState
      title="Pick a changed file"
      body="Select a file from the left to inspect its diff against HEAD."
    />
  );
}

const KANBAN_EMPTY_ANCHOR = "__kanban-empty-anchor__";

type KanbanAnchor = {
  tabId: string;
  activationRequestId: number;
};

export function EditorArea() {
  const dispatch = useAppDispatch();
  useNetworkAvailabilityRecovery();
  const { dictationState, toggleDictation } = useDictation();
  // Kanban is the app landing surface on fresh launch/restart. Anchor it to the
  // empty-tab state only; explicit tab/cockpit navigation changes the active
  // anchor and therefore leaves the board without any harness-driven UI action.
  const [kanbanAnchor, setKanbanAnchor] = useState<KanbanAnchor | null>({
    tabId: KANBAN_EMPTY_ANCHOR,
    activationRequestId: 0,
  });
  const [showAbout, setShowAbout] = useState(false);
  const [showAppSettings, setShowAppSettings] = useState(false);
  const [showManualPiSession, setShowManualPiSession] = useState(false);
  const [showHarnessSyncRepairSession, setShowHarnessSyncRepairSession] = useState(false);
  const [showLocalHarnessCheckRepairSession, setShowLocalHarnessCheckRepairSession] =
    useState(false);
  const [kanbanFilterToolbarState, setKanbanFilterToolbarState] =
    useState<KanbanFilterToolbarState | null>(null);
  const [showKanbanVelocity, setShowKanbanVelocity] = useState(false);
  const { openPiSession, canOpenPiSession } = usePiSessionShell();
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const selectedEpicId = useAppSelector((s: RootState) => s.selection.epicId);
  const highlightedTaskPath = useAppSelector(selectHighlightedTaskPath);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);
  const harnessDivergenceIndicator = useAppSelector(selectHarnessDivergenceIndicator);
  const liveCockpitSessionIds = useAppSelector(selectActivePiRpcCockpitSessionIds);
  const ciMonitorRecordsByTaskPath = useAppSelector(selectCiMonitorRecordsByTaskPath);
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
  const tabActivationRequestId = useAppSelector(selectTabActivationRequestId);
  const currentKanbanAnchor = activeTabId ?? KANBAN_EMPTY_ANCHOR;
  const showKanbanBoard =
    kanbanAnchor?.tabId === currentKanbanAnchor &&
    kanbanAnchor.activationRequestId === tabActivationRequestId;

  const markdownModes = useAppSelector((s: RootState) => s.tabs.markdownModeByTabId);
  const markdownModesByPath = useAppSelector((s: RootState) => s.tabs.markdownModeByPath ?? {});

  // Git diff
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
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

  const openKanbanBoard = useCallback(() => {
    setShowKanbanVelocity(false);
    setKanbanAnchor({ tabId: currentKanbanAnchor, activationRequestId: tabActivationRequestId });
  }, [currentKanbanAnchor, tabActivationRequestId]);

  const hideKanbanBoard = useCallback(() => {
    setShowKanbanVelocity(false);
    setKanbanAnchor(null);
  }, []);

  const handleNewPiSession = useCallback(() => {
    setShowManualPiSession(true);
  }, []);

  const handleHarnessSyncRepairSession = useCallback(() => {
    setShowHarnessSyncRepairSession(true);
  }, []);

  const handleLocalHarnessCheckRepairSession = useCallback(() => {
    setShowLocalHarnessCheckRepairSession(true);
  }, []);

  const startManualPiSession = useCallback(
    async ({
      mode,
      overrides,
      epic,
      guidedCreateTaskIntake,
      resumeSession,
    }: NewPiSessionModeDialogStart) => {
      if (mode === "create-task") {
        if (!guidedCreateTaskIntake) throw new Error("Create task intake is missing.");
        await dispatch(
          startGuidedCreateTaskSession({
            intake: guidedCreateTaskIntake,
            sessionOverrides: overrides,
          }),
        ).unwrap();
        setShowManualPiSession(false);
        hideKanbanBoard();
        return;
      }

      const initialPrompt =
        mode === "epic-assistant" && epic
          ? await buildWorkspaceEpicAssistantPrompt({ epic, workspaceRoot })
          : undefined;

      setShowManualPiSession(false);
      hideKanbanBoard();
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      if (mode === "resume") {
        if (!resumeSession?.path.trim()) throw new Error("Choose a session to resume.");
        openPiSession({ showCockpit: true, overrides, resumeSession });
        return;
      }
      if (mode === "epic-assistant" && epic && initialPrompt) {
        openPiSession({
          showCockpit: true,
          overrides,
          label: buildEpicAssistantPiSessionLabel(epic),
          sessionName: buildEpicAssistantPiSessionName(epic),
          initialPrompt,
        });
        return;
      }
      openPiSession({ showCockpit: true, overrides });
    },
    [dispatch, hideKanbanBoard, openPiSession, workspaceRoot],
  );

  const startHarnessSyncRepairPiSession = useCallback(
    async (overrides?: PiSessionOverrides) => {
      let prompt: string;
      try {
        prompt = await buildWorkspaceHarnessSyncRepairPrompt({
          workspaceRoot,
          statuses: allReposGitStatus,
          indicator: harnessDivergenceIndicator,
        });
      } catch (error) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      setShowHarnessSyncRepairSession(false);
      hideKanbanBoard();
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      openPiSession({
        showCockpit: true,
        overrides,
        label: "Harness sync repair",
        sessionName: "Harness sync repair",
        initialPrompt: prompt,
      });
    },
    [
      allReposGitStatus,
      dispatch,
      harnessDivergenceIndicator,
      hideKanbanBoard,
      openPiSession,
      workspaceRoot,
    ],
  );

  const startRemoteCiRepairPiSession = useCallback(
    async (task: TaskSummary, request: KanbanRemoteCiRequest) => {
      const prompt = await buildRemoteCiRepairPrompt({
        workspaceRoot,
        task,
        request,
        run:
          task.kanban?.remoteCi?.runHistory
            .filter((item) => item.requestIds.includes(request.requestId))
            .slice(-1)[0] ?? null,
      });
      hideKanbanBoard();
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      openPiSession({
        showCockpit: true,
        label: `Remote CI repair · ${task.id}`,
        sessionName: `Remote CI repair · ${task.id}`,
        initialPrompt: prompt,
      });
    },
    [dispatch, hideKanbanBoard, openPiSession, workspaceRoot],
  );

  const startLocalHarnessCheckRepairPiSession = useCallback(
    async (overrides?: PiSessionOverrides) => {
      let prompt: string;
      try {
        prompt = await buildWorkspaceLocalHarnessCheckRepairPrompt({
          workspaceRoot,
          record: workspaceCiMonitorRecord,
          sweepInFlight: ciMonitorInFlight,
          lastSweepAt: ciMonitorLastSweepAt,
          lastError: ciMonitorLastError,
        });
      } catch (error) {
        throw error instanceof Error ? error : new Error(String(error));
      }
      setShowLocalHarnessCheckRepairSession(false);
      hideKanbanBoard();
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      openPiSession({
        showCockpit: true,
        overrides,
        label: "Local Check repair",
        sessionName: "Local Check repair",
        initialPrompt: prompt,
      });
    },
    [
      ciMonitorInFlight,
      ciMonitorLastError,
      ciMonitorLastSweepAt,
      dispatch,
      hideKanbanBoard,
      openPiSession,
      workspaceCiMonitorRecord,
      workspaceRoot,
    ],
  );

  const handleKanbanFilterToolbarStateChange = useCallback(
    (state: KanbanFilterToolbarState | null) => setKanbanFilterToolbarState(state),
    [],
  );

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

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const isCommandOnly = event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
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
  }, [handleCockpitOpen, handleNewPiSession, openKanbanBoard]);

  function openKanbanTask(task: TaskSummary) {
    void dispatch(openTaskByPath({ taskPath: task.path }));
    dispatch(userCockpitShown());
    dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
    hideKanbanBoard();
  }

  async function applyKanbanTransitionForTask(task: TaskSummary, request: KanbanTransitionRequest) {
    await dispatch(applyKanbanTransition({ task, request })).unwrap();
  }

  async function startKanbanDispatcherForTask(
    task: TaskSummary,
    hitlGates: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
  ) {
    await dispatch(startKanbanSchedulerDispatcher({ task, hitlGates, sessionOverrides })).unwrap();
  }

  async function resumeKanbanDispatcherForTask(task: TaskSummary) {
    await dispatch(resumeKanbanSchedulerDispatcher({ task })).unwrap();
  }

  function openKanbanArtifact(task: TaskSummary, fileName: string) {
    hideKanbanBoard();
    void dispatch(openTaskArtifactForTask({ task, fileName }));
  }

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
            <span className="breadcrumb-filename">No surface selected</span>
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
              title="New Pi Session (⌘⇧N)"
              aria-label="New Pi Session"
            >
              🤖
              <span className="editor-action-shortcut" aria-hidden="true">
                ⌘⇧N
              </span>
            </button>

            {showKanbanBoard ? (
              <>
                <button
                  type="button"
                  className={`editor-action-btn${kanbanFilterToolbarState && !kanbanFilterToolbarState.filtersCollapsed ? " active" : ""}`}
                  onClick={() => kanbanFilterToolbarState?.toggleFilters()}
                  title="Filters"
                  aria-label="Filters"
                  aria-expanded={
                    kanbanFilterToolbarState ? !kanbanFilterToolbarState.filtersCollapsed : false
                  }
                  aria-controls="kanban-filter-panel"
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M2.5 3.5h11" />
                    <path d="M5.5 7.5h5" />
                    <path d="M7.3 11.5h1.4" />
                  </svg>
                </button>
                <button
                  type="button"
                  className={`editor-action-btn${showKanbanVelocity ? " active" : ""}`}
                  onClick={() => setShowKanbanVelocity(true)}
                  title="Velocity"
                  aria-label="Velocity"
                  aria-pressed={showKanbanVelocity}
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M2.5 13.5h11" />
                    <path d="M4 11V7.5" />
                    <path d="M8 11V4.5" />
                    <path d="M12 11V6" />
                    <path d="M3 7.5h2" />
                    <path d="M7 4.5h2" />
                    <path d="M11 6h2" />
                  </svg>
                </button>
              </>
            ) : null}
          </div>

          <span className="editor-toolbar-divider" aria-hidden="true" />

          <div className="editor-toolbar-group">
            {/* Cockpit open */}
            <button
              className={`editor-action-btn editor-action-btn--featured${!showKanbanBoard && activeTab?.kind === "live-cockpit" ? " active" : ""}`}
              onClick={handleCockpitOpen}
              title="Open live cockpit (⌘5)"
              aria-label="Open live cockpit"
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
            >
              <span className="editor-action-icon" aria-hidden="true">
                ▦
              </span>
              <span className="editor-action-label">Kanban</span>
              <span className="editor-action-shortcut" aria-hidden="true">
                ⌘6
              </span>
            </button>
          </div>

          <span className="editor-toolbar-divider" aria-hidden="true" />

          <div className="editor-toolbar-group">
            {/* Dictation */}
            <button
              className={`editor-action-btn${dictationState.kind === "listening" ? " active" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleDictation}
              title={
                dictationState.kind === "listening" ? "Stop dictation (F5)" : "Start dictation (F5)"
              }
            >
              🎤
            </button>

            {/* App settings */}
            <button
              className={`editor-action-btn${showAppSettings ? " active" : ""}`}
              onClick={() => setShowAppSettings(true)}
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

            {/* About */}
            <button
              className={`editor-action-btn${showAbout ? " active" : ""}`}
              onClick={() => setShowAbout(true)}
              title="About Pivan"
              aria-label="About Pivan"
            >
              ⓘ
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
            <MemoryIndicator />
          </div>
        </div>
      </div>

      <div className="panel-body editor-surface">
        {showKanbanBoard ? (
          <KanbanBoardPane
            workspace={workspaceSummary}
            selectedTaskPath={highlightedTaskPath}
            onOpenTask={openKanbanTask}
            onOpenArtifact={openKanbanArtifact}
            allReposGitStatus={allReposGitStatus}
            onApplyTransition={applyKanbanTransitionForTask}
            onStartDispatcher={startKanbanDispatcherForTask}
            onResumeDispatcher={resumeKanbanDispatcherForTask}
            liveCockpitSessionIds={liveCockpitSessionIds}
            ciMonitorRecordsByTaskPath={ciMonitorRecordsByTaskPath}
            onRemoteCiRepair={(task, request) => {
              void startRemoteCiRepairPiSession(task, request);
            }}
            onFilterToolbarStateChange={handleKanbanFilterToolbarStateChange}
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
              <DiffViewerPane
                selectedDiffPath={selectedDiffPath}
                originalContent={diffOriginalContent}
                modifiedContent={diffModifiedContent}
                diffNotice={diffNotice}
                isLoadingDiff={isLoadingDiff}
                isActive
              />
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
        ) : (
          <EmptyState
            title="Choose a surface"
            body="Open the Kanban board, cockpit, or a file to continue."
          />
        )}
      </div>

      {showKanbanVelocity && showKanbanBoard ? (
        <KanbanVelocityDialog
          workspace={workspaceSummary}
          onClose={() => setShowKanbanVelocity(false)}
        />
      ) : null}
      {showAbout ? <AboutDialog onClose={() => setShowAbout(false)} /> : null}
      {showAppSettings ? <AppSettingsModal onClose={() => setShowAppSettings(false)} /> : null}
      {showManualPiSession ? (
        <NewPiSessionModeDialog
          workspace={workspaceSummary}
          selectedEpicId={selectedEpicId}
          onCancel={() => setShowManualPiSession(false)}
          onStart={startManualPiSession}
        />
      ) : null}
      {showHarnessSyncRepairSession ? (
        <ManualPiSessionDialog
          title="Start harness sync repair Pi session"
          description="Start a guided Pi session with bounded harness sync diagnostics. Choose optional model and thinking overrides before the repair prompt is sent."
          overridesHelp="Overrides apply only to this repair session before the predefined diagnostics prompt. App Settings defaults still apply when unset."
          startLabel="Start repair session"
          startingLabel="Starting repair…"
          onCancel={() => setShowHarnessSyncRepairSession(false)}
          onStart={startHarnessSyncRepairPiSession}
        />
      ) : null}
      {showLocalHarnessCheckRepairSession ? (
        <ManualPiSessionDialog
          title="Start local harness Check repair Pi session"
          description="Start a guided Pi session with the current local harness Check snapshot. Choose optional model and thinking overrides before the repair prompt is sent."
          overridesHelp="Overrides apply only to this repair session before the predefined local Check diagnostics prompt. App Settings defaults still apply when unset."
          startLabel="Start repair session"
          startingLabel="Starting repair…"
          onCancel={() => setShowLocalHarnessCheckRepairSession(false)}
          onStart={startLocalHarnessCheckRepairPiSession}
        />
      ) : null}
    </section>
  );
}
