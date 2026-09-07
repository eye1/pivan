import { useCallback, useMemo, useState } from "react";
import { useCockpitAutoSelect } from "../hooks/useCockpitAutoSelect";
import { useCockpitAiMessageBrowser } from "../hooks/useCockpitAiMessageBrowser";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { RootState } from "../store/store";
import {
  selectCockpitTaskPath,
  selectCockpitIsPlanning,
  selectCockpitChecklist,
  selectCockpitTrace,
  selectCockpitFriction,
  selectCockpitPlan,
  selectCockpitTechSpec,
  selectCockpitSessionFiles,
  selectCockpitSessionFilesIncludingHarness,
} from "../store/selectors/cockpitSelectors";
import {
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
} from "../store/selectors/piRpcSelectors";
import {
  selectActivePiRpcCockpitSessionIds,
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
  selectEditingNowPath,
} from "../store/selectors/harnessSelectors";
import {
  selectCockpitDiffSelection,
  selectCockpitFollowLatest,
} from "../store/selectors/sessionsSelectors";
import { openFile, openTaskArtifactForTask } from "../store/thunks/tabsThunks";
import {
  resumeKanbanSchedulerDispatcher,
  startKanbanSchedulerDispatcher,
} from "../store/thunks/kanbanThunks";
import { revealFileInProjectBrowser } from "../store/thunks/workspaceThunks";
import { cockpitDiffSelected, cockpitFollowLatestSet } from "../store/slices/sessionsSlice";
import {
  cockpitAiActivityCategoryEnabledSet,
  cockpitRailPanelSet,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import { gitDiffPathSelected } from "../store/slices/gitSlice";
import { agentDiffTabOpened } from "../store/slices/tabsSlice";
import type { GitChangedFile, TaskSummary } from "../types";
import { findTaskForPath } from "../parsers";
import { countSessionFileEdits } from "../lib/cockpit";
import { formatError } from "../lib/format";
import { deriveKanbanCards } from "../lib/kanbanBoard";
import type { KanbanStartHitlGates, KanbanStartSessionOverrides } from "../lib/kanbanScheduler";
import { EmptyState } from "../sharedComponents";
import { CockpitAiTracePane } from "../components/CockpitAiTracePane";
import { createPiMarkdownFileReferenceResolver } from "../lib/piMarkdown";
import { CockpitGeneralWidgets } from "../components/CockpitGeneralWidgets";
import { KanbanTaskDetailContent } from "../components/kanban/KanbanTaskDetailContent";
import { PiSessionHarnessDock } from "./PiSessionPanel";
import { StartTaskConfirmationDialog } from "../components/kanban/KanbanStartTaskDialog";
import { deriveAiSessionContext } from "../lib/aiSessionContext";
import type { AiActivityCategory } from "../lib/aiActivityBrowser";
import { resolveMarkdownLinkTarget } from "../lib/markdownLinks";
import {
  selectAllReposGitStatus,
  selectIsLoadingAllReposGitStatus,
  selectSelectedDiffPath,
  selectDiffOriginalContent,
  selectDiffModifiedContent,
  selectIsLoadingDiff,
  selectDiffNotice,
} from "../store/selectors/gitSelectors";
import { selectCiMonitorRecordsByTaskPath } from "../store/selectors/ciMonitorSelectors";
import {
  selectDefaultKanbanDeployReleaseGate,
  selectDefaultKanbanQaSmokeGate,
  selectDefaultKanbanReviewPrGate,
} from "../store/selectors/uiPrefsSelectors";
import { piRpcHydrateActivityEntry } from "../services/piRpc";
import {
  compactHydrationFailed,
  compactHydrationStarted,
  compactHydrationSucceeded,
} from "../store/slices/piRpcSlice";
import {
  TaskCockpitChecklistTab,
  TaskCockpitFrictionTab,
  TaskCockpitPlanTab,
  TaskCockpitTechSpecTab,
  TaskCockpitTraceTab,
} from "../components/cockpit/TaskCockpitArtifactPanes";
import { TaskCockpitDiffTab } from "../components/cockpit/TaskCockpitDiffTab";
import { TaskCockpitGitStateTab } from "../components/cockpit/TaskCockpitGitStateTab";
import { TaskCockpitHeader, TaskCockpitTabs } from "../components/cockpit/TaskCockpitShell";
import { countFrictionEntries } from "../parsers/friction-parser";
import { parseChecklistDocument, summarizeChecklistItems } from "../parsers/checklist-parser";
import {
  makeTaskArtifactTab,
  resolveActiveCockpitTab,
  type CockpitTabId,
} from "../lib/taskCockpitShell";
import { buildTaskGitStateView } from "../lib/taskGitState";
import { loadDiff } from "../store/thunks/gitThunks";
import { selectVisibleTabs } from "../store/selectors/tabsSelectors";

// TaskCockpitPane — main live cockpit surface.
// T129: the cockpit is a selected-task tabbed workspace. Checklist, trace,
// friction, plan, tech spec, diff, and general session context live inside cockpit tabs.

export function TaskCockpitPane() {
  const dispatch = useAppDispatch();
  const cockpitTaskPath = useAppSelector(selectCockpitTaskPath);
  const cockpitIsPlanning = useAppSelector(selectCockpitIsPlanning);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);
  const isLoadingAllReposGitStatus = useAppSelector(selectIsLoadingAllReposGitStatus);
  const selectedGitDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
  const diffNotice = useAppSelector(selectDiffNotice);
  const isLoadingDiff = useAppSelector(selectIsLoadingDiff);
  const visibleTabs = useAppSelector(selectVisibleTabs);
  const liveCockpitSessionIds = useAppSelector(selectActivePiRpcCockpitSessionIds);
  const ciMonitorRecordsByTaskPath = useAppSelector(selectCiMonitorRecordsByTaskPath);
  const defaultQaSmokeGate = useAppSelector(selectDefaultKanbanQaSmokeGate);
  const defaultReviewPrGate = useAppSelector(selectDefaultKanbanReviewPrGate);
  const defaultDeployReleaseGate = useAppSelector(selectDefaultKanbanDeployReleaseGate);
  const cockpitEntry = useMemo(
    () =>
      cockpitTaskPath && workspace ? (findTaskForPath(workspace, cockpitTaskPath) ?? null) : null,
    [cockpitTaskPath, workspace],
  );
  const cockpitKanbanCard = useMemo(
    () =>
      cockpitTaskPath && workspace
        ? (deriveKanbanCards(workspace.epics).find((card) => card.task.path === cockpitTaskPath) ??
          null)
        : null,
    [cockpitTaskPath, workspace],
  );
  const task: TaskSummary | null = cockpitEntry?.task ?? null;
  const epic = cockpitEntry?.epic ?? null;

  const cockpitChecklist = useAppSelector(selectCockpitChecklist);
  const checklistPath = cockpitChecklist.path;
  const checklistContent = cockpitChecklist.content;
  const checklistProgress = useMemo(
    () =>
      checklistContent === null
        ? null
        : summarizeChecklistItems(parseChecklistDocument(checklistContent).phases),
    [checklistContent],
  );

  const cockpitTrace = useAppSelector(selectCockpitTrace);
  const tracePath = cockpitTrace.path;
  const traceContent = cockpitTrace.content;

  const cockpitFriction = useAppSelector(selectCockpitFriction);
  const frictionPath = cockpitFriction.path;
  const frictionContent = cockpitFriction.content;
  const frictionEntryCount = useMemo(
    () => countFrictionEntries(frictionContent),
    [frictionContent],
  );

  const cockpitPlan = useAppSelector(selectCockpitPlan);
  const planPath = cockpitPlan.path;
  const planContent = cockpitPlan.content;

  const cockpitTechSpec = useAppSelector(selectCockpitTechSpec);
  const techSpecPath = cockpitTechSpec.path;
  const techSpecContent = cockpitTechSpec.content;
  const hasReadableTechSpec = techSpecContent !== null;
  const resolveFileReference = useMemo(
    () =>
      createPiMarkdownFileReferenceResolver([
        checklistPath,
        tracePath,
        frictionPath,
        planPath,
        hasReadableTechSpec ? techSpecPath : null,
      ]),
    [checklistPath, frictionPath, hasReadableTechSpec, planPath, techSpecPath, tracePath],
  );

  const activeCockpitRailPanel = useAppSelector((s: RootState) => s.uiPrefs.activeCockpitRailPanel);
  const activeCockpitTab: CockpitTabId = resolveActiveCockpitTab(
    activeCockpitRailPanel,
    hasReadableTechSpec,
  );
  const cockpitAiActivityEnabledCategories = useAppSelector(
    (s: RootState) => s.uiPrefs.cockpitAiActivityEnabledCategories,
  );

  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const defaultCockpitSessionFiles = useAppSelector(selectCockpitSessionFiles);
  const cockpitSessionFilesIncludingHarness = useAppSelector(
    selectCockpitSessionFilesIncludingHarness,
  );
  const piRpcActivityLog = useAppSelector((s: RootState) =>
    selectPiRpcActivityLogForSession(s, livePiRpcSessionId),
  );
  const piSessionStatusSnapshot = useAppSelector((s: RootState) =>
    selectPiSessionStatusSnapshotForSession(s, livePiRpcSessionId),
  );
  const isLivePiRpcRunning = useAppSelector((s: RootState) =>
    livePiRpcSessionId ? (s.piRpc.sessions[livePiRpcSessionId]?.isRunning ?? false) : false,
  );

  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const cockpitFollowLatest = useAppSelector(selectCockpitFollowLatest);

  const [isWhatsLeftExpanded, setIsWhatsLeftExpanded] = useState(false);
  const [includeHarnessDiffFiles, setIncludeHarnessDiffFiles] = useState(false);
  const [startDialogTaskPath, setStartDialogTaskPath] = useState<string | null>(null);
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);
  const workspaceRoot = workspace?.root ?? null;
  const detailsStartDialogCard =
    startDialogTaskPath && cockpitKanbanCard?.task.path === startDialogTaskPath
      ? cockpitKanbanCard
      : null;
  const checklistTab = makeTaskArtifactTab(
    "task-cockpit-checklist",
    checklistPath,
    checklistContent,
    "checklist.md",
  );
  const traceTab = makeTaskArtifactTab("task-cockpit-trace", tracePath, traceContent, "trace.md");
  const frictionTab = makeTaskArtifactTab(
    "task-cockpit-friction",
    frictionPath,
    frictionContent,
    "friction.md",
  );
  const planTab = makeTaskArtifactTab("task-cockpit-plan", planPath, planContent, "plan.md");
  const techSpecTab = hasReadableTechSpec
    ? makeTaskArtifactTab("task-cockpit-tech-spec", techSpecPath, techSpecContent, "tech-spec.md")
    : null;
  const cockpitSessionFiles = includeHarnessDiffFiles
    ? cockpitSessionFilesIncludingHarness
    : defaultCockpitSessionFiles;
  const diffEditCount = countSessionFileEdits(cockpitSessionFiles);
  const taskGitStateView = useMemo(
    () =>
      buildTaskGitStateView(
        cockpitKanbanCard?.task.kanban ?? null,
        allReposGitStatus,
        isLoadingAllReposGitStatus,
      ),
    [allReposGitStatus, cockpitKanbanCard?.task.kanban, isLoadingAllReposGitStatus],
  );
  const cockpitGitSelectedDiffPath = useMemo(() => {
    if (!selectedGitDiffPath) return null;
    return taskGitStateView.repos.some((repo) =>
      repo.files.some((file) => file.path === selectedGitDiffPath),
    )
      ? selectedGitDiffPath
      : null;
  }, [selectedGitDiffPath, taskGitStateView.repos]);
  const aiSessionContext = useMemo(
    () => deriveAiSessionContext(piRpcActivityLog),
    [piRpcActivityLog],
  );
  const handleAiActivityCategoryEnabledChange = useCallback(
    (category: AiActivityCategory, enabled: boolean) => {
      dispatch(cockpitAiActivityCategoryEnabledSet({ category, enabled }));
    },
    [dispatch],
  );

  const {
    aiActivityBrowser,
    aiActivityEnabledCategories,
    setAiActivityCategoryEnabled,
    aiMessageCounts,
    browsableAiMessages,
    selectedAiMessage,
    selectedAiMessageIsStreaming,
    selectedAiMessagePosition,
    isAiPinnedToLatest,
    isShowingLatestAiMessage,
    hasOlderAiMessage,
    hasNewerAiMessage,
    browseAiMessage,
    pinLatestAiMessage,
  } = useCockpitAiMessageBrowser({
    aiSessionContext,
    piRpcActivityLog,
    isLivePiRpcRunning,
    enabledCategories: cockpitAiActivityEnabledCategories,
    onEnabledCategoryChange: handleAiActivityCategoryEnabledChange,
  });

  useCockpitAutoSelect(liveCockpitSessionId, cockpitSessionFiles);

  const handleReadFileOpen = useCallback(
    (path: string) => {
      void dispatch(openFile({ path, source: "project" }));
    },
    [dispatch],
  );

  const handleMarkdownLinkClick = useCallback(
    async (tabPath: string, href: string | undefined) => {
      const target = resolveMarkdownLinkTarget(tabPath, href);

      if (target.type === "external") {
        try {
          await openUrl(target.href);
          dispatch(workspaceErrorSet(null));
        } catch (error) {
          dispatch(workspaceErrorSet(formatError(error, `open URL ${target.href}`)));
        }
        return;
      }

      if (target.type === "unsupported") {
        dispatch(workspaceErrorSet(`Unsupported markdown link protocol: ${target.href}`));
        return;
      }

      if (target.type === "ignore") return;

      try {
        await dispatch(
          openFile({
            path: target.path,
            source: tabPath.endsWith("/__pi_rpc_activity__.md") ? "project" : "task-artifact",
          }),
        ).unwrap();
        dispatch(workspaceErrorSet(null));
      } catch (error) {
        dispatch(workspaceErrorSet(formatError(error, `open link ${href}`)));
      }
    },
    [dispatch],
  );

  const hydrateCompactActivityEntry = useCallback(
    (compactId: string) => {
      if (!livePiRpcSessionId) return;
      const compactEntry = piRpcActivityLog.find(
        (entry) => entry.type === "compact" && entry.id === compactId,
      );
      if (!compactEntry || compactEntry.type !== "compact" || !compactEntry.hydrateRef) return;
      dispatch(compactHydrationStarted({ sessionId: livePiRpcSessionId, compactId }));
      void piRpcHydrateActivityEntry(compactEntry.hydrateRef, compactEntry.originalType)
        .then(({ entry }) => {
          dispatch(compactHydrationSucceeded({ sessionId: livePiRpcSessionId, compactId, entry }));
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          dispatch(
            compactHydrationFailed({ sessionId: livePiRpcSessionId, compactId, error: message }),
          );
        });
    },
    [dispatch, livePiRpcSessionId, piRpcActivityLog],
  );

  function selectDiff(selection: typeof cockpitDiffSelection) {
    if (liveCockpitSessionId !== null) {
      dispatch(cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection, source: "user" }));
    }
  }

  function openGitDiff(file: GitChangedFile) {
    dispatch(gitDiffPathSelected(file.path));
    void dispatch(loadDiff({ path: file.path, openTabs: visibleTabs }));
  }

  async function startDetailsDispatcher(
    nextTask: TaskSummary,
    hitlGates: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
  ) {
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await dispatch(
        startKanbanSchedulerDispatcher({ task: nextTask, hitlGates, sessionOverrides }),
      ).unwrap();
      setStartDialogTaskPath(null);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  async function resumeDetailsDispatcher(nextTask: TaskSummary) {
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await dispatch(resumeKanbanSchedulerDispatcher({ task: nextTask })).unwrap();
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  function renderAiTraceTab() {
    return (
      <CockpitAiTracePane
        aiActivityBrowser={aiActivityBrowser}
        aiActivityEnabledCategories={aiActivityEnabledCategories}
        setAiActivityCategoryEnabled={setAiActivityCategoryEnabled}
        aiMessageCounts={aiMessageCounts}
        browsableAiMessages={browsableAiMessages}
        selectedAiMessage={selectedAiMessage}
        selectedAiMessageIsStreaming={selectedAiMessageIsStreaming}
        selectedAiMessagePosition={selectedAiMessagePosition}
        isAiPinnedToLatest={isAiPinnedToLatest}
        isShowingLatestAiMessage={isShowingLatestAiMessage}
        hasOlderAiMessage={hasOlderAiMessage}
        hasNewerAiMessage={hasNewerAiMessage}
        browseAiMessage={browseAiMessage}
        pinLatestAiMessage={pinLatestAiMessage}
        isLivePiRpcRunning={isLivePiRpcRunning}
        piRpcActivityLog={piRpcActivityLog}
        onHydrateCompactEntry={hydrateCompactActivityEntry}
        onOpenMarkdownLink={(href) =>
          void handleMarkdownLinkClick(`${workspaceRoot ?? ""}/__pi_rpc_activity__.md`, href)
        }
        resolveFileReference={resolveFileReference}
      />
    );
  }

  function renderSessionTab() {
    return (
      <section className="task-cockpit-session-tab" aria-label="Cockpit Session Pi Harness">
        <PiSessionHarnessDock />
      </section>
    );
  }

  function renderGeneralTab() {
    return (
      <CockpitGeneralWidgets
        piRpcActivityLog={piRpcActivityLog}
        piSessionStatusSnapshot={piSessionStatusSnapshot}
        aiSessionContext={aiSessionContext}
        workspaceRoot={workspaceRoot}
        onOpenReadFile={handleReadFileOpen}
      />
    );
  }

  function renderDetailsTab() {
    if (!task) {
      return (
        <EmptyState
          title="No live task details"
          body="Details appear once the live Pi session is associated with a task."
        />
      );
    }
    if (!workspace) {
      return (
        <EmptyState
          title="Workspace summary unavailable"
          body="Refresh the workspace so the cockpit can derive the Kanban detail model."
        />
      );
    }
    if (!cockpitKanbanCard) {
      return (
        <EmptyState
          title="Task details unavailable"
          body="The live task is not present in the finalized Kanban card projection yet."
        />
      );
    }

    return (
      <div
        className="kanban-detail-rail task-cockpit-details-pane"
        aria-label="Cockpit task detail"
      >
        <KanbanTaskDetailContent
          card={cockpitKanbanCard}
          mode="cockpit"
          className="task-cockpit-details-scroll"
          onOpenArtifact={(nextTask, fileName) =>
            dispatch(openTaskArtifactForTask({ task: nextTask, fileName, source: "task-cockpit" }))
          }
          onStartDispatcher={(nextTask) => {
            setDispatcherError(null);
            setStartDialogTaskPath(nextTask.path);
          }}
          onResumeDispatcher={(nextTask) => resumeDetailsDispatcher(nextTask)}
          dispatcherSaving={dispatcherSaving}
          dispatcherError={dispatcherError}
          allReposGitStatus={allReposGitStatus}
          liveCockpitSessionIds={liveCockpitSessionIds}
          ciMonitorRecord={ciMonitorRecordsByTaskPath[cockpitKanbanCard.task.path]}
        />
      </div>
    );
  }

  function renderActiveTab() {
    switch (activeCockpitTab) {
      case "session":
        return renderSessionTab();
      case "checklist":
        return (
          <TaskCockpitChecklistTab
            task={task}
            tab={checklistTab}
            content={checklistContent}
            isWhatsLeftExpanded={isWhatsLeftExpanded}
            onToggleWhatsLeft={() => setIsWhatsLeftExpanded((c) => !c)}
            onOpenMarkdownLink={handleMarkdownLinkClick}
          />
        );
      case "trace":
        return (
          <TaskCockpitTraceTab
            task={task}
            tab={traceTab}
            content={traceContent}
            onOpenMarkdownLink={handleMarkdownLinkClick}
          />
        );
      case "friction":
        return (
          <TaskCockpitFrictionTab
            task={task}
            tab={frictionTab}
            content={frictionContent}
            onOpenMarkdownLink={handleMarkdownLinkClick}
          />
        );
      case "plan":
        return (
          <TaskCockpitPlanTab
            task={task}
            tab={planTab}
            content={planContent}
            onOpenMarkdownLink={handleMarkdownLinkClick}
          />
        );
      case "tech-spec":
        return (
          <TaskCockpitTechSpecTab
            task={task}
            tab={techSpecTab}
            content={techSpecContent}
            onOpenMarkdownLink={handleMarkdownLinkClick}
          />
        );
      case "diff":
        return (
          <TaskCockpitDiffTab
            key={liveCockpitSessionId}
            files={cockpitSessionFiles}
            defaultFiles={defaultCockpitSessionFiles}
            filesIncludingHarness={cockpitSessionFilesIncludingHarness}
            selected={cockpitDiffSelection}
            followLatest={cockpitFollowLatest}
            includeHarnessFiles={includeHarnessDiffFiles}
            workspaceRoot={workspaceRoot}
            onIncludeHarnessFilesChange={setIncludeHarnessDiffFiles}
            onSelect={selectDiff}
            onRevealFile={(filePath) => dispatch(revealFileInProjectBrowser({ filePath }))}
            onOpenAgentDiffTab={(path, edits) => dispatch(agentDiffTabOpened({ path, edits }))}
            onFollowLatestChange={(enabled) => {
              if (liveCockpitSessionId !== null) {
                dispatch(cockpitFollowLatestSet({ sessionId: liveCockpitSessionId, enabled }));
              }
            }}
          />
        );
      case "git":
        return (
          <TaskCockpitGitStateTab
            view={taskGitStateView}
            selectedDiffPath={cockpitGitSelectedDiffPath}
            diffOriginalContent={diffOriginalContent}
            diffModifiedContent={diffModifiedContent}
            diffNotice={diffNotice}
            isLoadingDiff={isLoadingDiff}
            onOpenDiff={openGitDiff}
            onRevealFile={(file) => dispatch(revealFileInProjectBrowser({ filePath: file.path }))}
          />
        );
      case "ai":
        return renderAiTraceTab();
      case "details":
        return renderDetailsTab();
      case "general":
      default:
        return renderGeneralTab();
    }
  }

  return (
    <div className="task-cockpit-surface task-cockpit-pane">
      <TaskCockpitHeader
        epic={epic}
        task={task}
        isPlanning={cockpitIsPlanning}
        editingNowPath={editingNowPath}
        workspaceRoot={workspaceRoot}
        onRevealEditingPath={(filePath) => dispatch(revealFileInProjectBrowser({ filePath }))}
      />

      <TaskCockpitTabs
        activeTab={activeCockpitTab}
        hasReadableTechSpec={hasReadableTechSpec}
        frictionBadgeCount={frictionEntryCount}
        checklistProgress={checklistProgress}
        diffBadgeCount={diffEditCount}
        gitBadgeCount={taskGitStateView.changedFileCount}
        onSelectTab={(tabId) => dispatch(cockpitRailPanelSet(tabId))}
      />

      <section className={`task-cockpit-tab-panel tab-${activeCockpitTab}`}>
        {renderActiveTab()}
      </section>

      {detailsStartDialogCard ? (
        <StartTaskConfirmationDialog
          key={detailsStartDialogCard.task.path}
          task={detailsStartDialogCard.task}
          saving={dispatcherSaving}
          error={dispatcherError}
          defaultQaSmokeGate={defaultQaSmokeGate}
          defaultReviewPrGate={defaultReviewPrGate}
          defaultDeployReleaseGate={defaultDeployReleaseGate}
          onCancel={() => setStartDialogTaskPath(null)}
          onStart={(gates, sessionOverrides) =>
            void startDetailsDispatcher(detailsStartDialogCard.task, gates, sessionOverrides)
          }
        />
      ) : null}
    </div>
  );
}
