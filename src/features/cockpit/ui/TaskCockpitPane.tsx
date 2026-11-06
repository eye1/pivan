import { useCallback, useMemo, useState } from "react";
import { useCockpitAutoSelect } from "../hooks/useCockpitAutoSelect";
import { useCockpitFrictionProposalAction } from "../hooks/useCockpitFrictionProposalAction";
import { usePiSessionShell } from "../../session-launch/hooks/usePiSessionShell";
import { useCockpitAiMessageBrowser } from "../hooks/useCockpitAiMessageBrowser";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { useCockpitCommands } from "../hooks/useCockpitCommands";
import { useCockpitActivityHydration } from "../hooks/useCockpitActivityHydration";
import type { RootState } from "../../../store/store";
import {
  selectCockpitTaskPath,
  selectCockpitIsPlanning,
  selectCockpitChecklist,
  selectCockpitTrace,
  selectCockpitFriction,
  selectCockpitPlan,
  selectCockpitTechSpec,
  selectCockpitArtifactView,
  selectCockpitSessionFiles,
  selectCockpitSessionFilesIncludingHarness,
} from "../state/cockpitSelectors";
import {
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
  selectPiResponseMeasurementForSession,
  selectPiSessionTimingForSession,
} from "../../session-interaction/state/piRpcSelectors";
import {
  selectActivePiRpcCockpitSessionIds,
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import { selectCockpitDiffSelection, selectCockpitFollowLatest } from "../state/sessionsSelectors";
import { openTaskArtifactForTask } from "../../editor/commands";
import { resumeKanbanSchedulerDispatcher } from "../../kanban/state/kanbanThunks";
import { revealFileInProjectBrowser } from "../../workspace";
import { cockpitFollowLatestSet } from "../../../store/slices/sessionsSlice";
import {
  cockpitAiActivityCategoryEnabledSet,
  cockpitRailPanelSet,
} from "../../../store/slices/uiPrefsSlice";
import { agentDiffTabOpened } from "../../editor/state/tabsSlice";
import type { TaskSummary } from "../../../types";
import { findTaskForPath } from "../../workspace/model/project-tree";
import { countSessionFileEdits } from "../domain/cockpit";
import { deriveKanbanCards, getKanbanLaneTitle } from "../../kanban/model/kanbanBoard";
import { EmptyState } from "../../../sharedComponents";
import { CockpitAiTracePane } from "./CockpitAiTracePane";
import { createPiMarkdownFileReferenceResolver } from "../../session-interaction/domain/piMarkdown";
import { CockpitGeneralWidgets } from "./CockpitGeneralWidgets";
import { useContextComposition } from "../../session-interaction/hooks/useContextComposition";
import { KanbanTaskDetailContent } from "../../kanban/ui/KanbanTaskDetailContent";
import { PiSessionHarnessDock } from "../../../surfaces/PiSessionPanel";
import { deriveAiSessionContext } from "../../../shared/aiSessionContext";
import type { AiActivityCategory } from "../domain/aiActivityBrowser";
import {
  selectAllReposGitStatus,
  selectIsLoadingAllReposGitStatus,
  selectSelectedDiffPath,
  selectDiffOriginalContent,
  selectDiffModifiedContent,
  selectIsLoadingDiff,
  selectDiffNotice,
} from "../../git/state/gitSelectors";
import { selectCiMonitorRecordsByTaskPath } from "../../monitoring/state/ciMonitorSelectors";
import {
  TaskCockpitChecklistTab,
  TaskCockpitFrictionTab,
  TaskCockpitPlanTab,
  TaskCockpitTechSpecTab,
  TaskCockpitTraceTab,
} from "./TaskCockpitArtifactPanes";
import { SmokeScreenshots } from "./SmokeScreenshots";
import { selectSmokeScreenshotName } from "../../../store/selectors/uiPrefsSelectors";
import { chooseSmokeScreenshot } from "../../../store/thunks/smokeScreenshotThunks";
import { useSmokeScreenshotList } from "../hooks/useSmokeScreenshotList";
import { TaskCockpitDiffTab } from "./TaskCockpitDiffTab";
import { TaskCockpitGitStateTab } from "./TaskCockpitGitStateTab";
import { TaskCockpitHeader, TaskCockpitTabs } from "./TaskCockpitShell";
import { SessionToolBoundaryGuard } from "../../session-interaction/ui/SessionToolBoundaryGuard";
import { resolveActiveCockpitTab, type CockpitTabId } from "../domain/taskCockpitShell";
import { buildTaskGitStateView } from "../../git/domain/taskGitState";
import { selectVisibleTabs } from "../../editor/state/tabsSelectors";

// This stable gesture needs dispatch, not the Pane's catalog/activity render scope.
function useAiActivityCategoryChange() {
  const dispatch = useAppDispatch();
  return useCallback(
    (category: AiActivityCategory, enabled: boolean) => {
      dispatch(cockpitAiActivityCategoryEnabledSet({ category, enabled }));
    },
    [dispatch],
  );
}

// TaskCockpitPane — main live cockpit surface.
// T129: the cockpit is a selected-task tabbed workspace. Checklist, trace,
// friction, plan, tech spec, diff, and general session context live inside cockpit tabs.

export function TaskCockpitPane() {
  const dispatch = useAppDispatch();
  const { canOpenPiSession, openPiSession } = usePiSessionShell();
  const frictionProposalAction = useCockpitFrictionProposalAction({
    canOpenPiSession,
    openPiSession,
  });
  const cockpitTaskPath = useAppSelector(selectCockpitTaskPath);
  const cockpitIsPlanning = useAppSelector(selectCockpitIsPlanning);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const allReposGitStatus = useAppSelector(selectAllReposGitStatus);
  const isLoadingAllReposGitStatus = useAppSelector(selectIsLoadingAllReposGitStatus);
  const selectedGitDiffPath = useAppSelector(selectSelectedDiffPath);
  const diffOriginalContent = useAppSelector(selectDiffOriginalContent);
  const diffPreview = useAppSelector((state) => state.git.diffPreview);
  const diffModifiedContent = useAppSelector(selectDiffModifiedContent);
  const diffNotice = useAppSelector(selectDiffNotice);
  const isLoadingDiff = useAppSelector(selectIsLoadingDiff);
  const visibleTabs = useAppSelector(selectVisibleTabs);
  const liveCockpitSessionIds = useAppSelector(selectActivePiRpcCockpitSessionIds);
  const ciMonitorRecordsByTaskPath = useAppSelector(selectCiMonitorRecordsByTaskPath);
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
  const {
    checklistProgress,
    frictionEntryCount,
    hasReadableTechSpec,
    checklistTab,
    traceTab,
    frictionTab,
    planTab,
    techSpecTab,
  } = useAppSelector(selectCockpitArtifactView);

  const cockpitTrace = useAppSelector(selectCockpitTrace);
  const tracePath = cockpitTrace.path;
  const traceContent = cockpitTrace.content;

  const cockpitFriction = useAppSelector(selectCockpitFriction);
  const frictionPath = cockpitFriction.path;
  const frictionContent = cockpitFriction.content;

  const cockpitPlan = useAppSelector(selectCockpitPlan);
  const planPath = cockpitPlan.path;
  const planContent = cockpitPlan.content;

  const cockpitTechSpec = useAppSelector(selectCockpitTechSpec);
  const techSpecPath = cockpitTechSpec.path;
  const techSpecContent = cockpitTechSpec.content;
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
    Boolean(cockpitTaskPath),
  );
  const cockpitAiActivityEnabledCategories = useAppSelector(
    (s: RootState) => s.uiPrefs.cockpitAiActivityEnabledCategories,
  );

  const liveCockpitSessionId = useAppSelector(selectLiveCockpitSessionId);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const contextComposition = useContextComposition(
    livePiRpcSessionId,
    activeCockpitTab === "general",
  );
  const inspectionSessionPath = useAppSelector((s) =>
    livePiRpcSessionId ? (s.piRpc.sessions[livePiRpcSessionId]?.activeSessionPath ?? null) : null,
  );
  const inspectionActivityGeneration = useAppSelector((s) =>
    livePiRpcSessionId ? (s.piRpc.sessions[livePiRpcSessionId]?.activityGeneration ?? 0) : 0,
  );
  const activityAvailable = useAppSelector((s) =>
    Boolean(livePiRpcSessionId && s.piRpc.sessions[livePiRpcSessionId]),
  );
  const defaultCockpitSessionFiles = useAppSelector(selectCockpitSessionFiles);
  const cockpitSessionFilesIncludingHarness = useAppSelector(
    selectCockpitSessionFilesIncludingHarness,
  );
  const piRpcActivityLog = useAppSelector((s: RootState) =>
    selectPiRpcActivityLogForSession(s, livePiRpcSessionId),
  );
  const activityRange = useAppSelector((s) =>
    livePiRpcSessionId ? s.piRpc.sessions[livePiRpcSessionId]?.activityRange : null,
  );
  const piSessionStatusSnapshot = useAppSelector((s: RootState) =>
    selectPiSessionStatusSnapshotForSession(s, livePiRpcSessionId),
  );
  const timing = useAppSelector((state) =>
    selectPiSessionTimingForSession(state, livePiRpcSessionId),
  );
  const timingIdentity = useAppSelector((state) => {
    const session = livePiRpcSessionId ? state.piRpc.sessions[livePiRpcSessionId] : undefined;
    return JSON.stringify([
      livePiRpcSessionId,
      session?.activeSessionPath,
      session?.connectionGeneration,
      session?.activityIdentityGeneration,
    ]);
  });
  const timingBoundary = useAppSelector((state) => {
    const session = livePiRpcSessionId ? state.piRpc.sessions[livePiRpcSessionId] : undefined;
    return JSON.stringify([
      session?.isConnected,
      session?.isRunning,
      session?.error,
      Object.entries(session?.liveResponse?.tools ?? {})
        .filter(([, status]) => status === "completed")
        .map(([id]) => id)
        .sort(),
    ]);
  });
  const responseMeasurement = useAppSelector((state) =>
    selectPiResponseMeasurementForSession(state, livePiRpcSessionId),
  );
  const isLivePiRpcRunning = useAppSelector((s: RootState) =>
    livePiRpcSessionId ? (s.piRpc.sessions[livePiRpcSessionId]?.isRunning ?? false) : false,
  );

  const cockpitDiffSelection = useAppSelector(selectCockpitDiffSelection);
  const cockpitFollowLatest = useAppSelector(selectCockpitFollowLatest);

  const [includeHarnessDiffFiles, setIncludeHarnessDiffFiles] = useState(false);
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);
  const workspaceRoot = workspace?.root ?? null;
  const smokeMetadata = useSmokeScreenshotList(workspaceRoot, cockpitTaskPath);
  const selectedSmokeName = useAppSelector((state) =>
    selectSmokeScreenshotName(
      state,
      liveCockpitSessionId,
      livePiRpcSessionId,
      workspaceRoot,
      cockpitTaskPath,
    ),
  );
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
  const handleAiActivityCategoryEnabledChange = useAiActivityCategoryChange();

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
    sessionId: livePiRpcSessionId,
    aiSessionContext,
    piRpcActivityLog,
    isLivePiRpcRunning,
    enabledCategories: cockpitAiActivityEnabledCategories,
    onEnabledCategoryChange: handleAiActivityCategoryEnabledChange,
  });

  useCockpitAutoSelect(liveCockpitSessionId, cockpitSessionFiles);

  const {
    handleInspectTool,
    handleReadFileOpen,
    handleMarkdownLinkClick,
    selectDiff,
    openGitDiff,
  } = useCockpitCommands({
    livePiRpcSessionId,
    liveCockpitSessionId,
    inspectionSessionPath,
    inspectionActivityGeneration,
    visibleTabs,
  });

  const selectedCompactIds =
    activeCockpitTab !== "ai"
      ? []
      : selectedAiMessage?.kind === "tool"
        ? [
            selectedAiMessage.inputCompactEntry?.id,
            selectedAiMessage.resultCompactEntry?.id,
          ].filter((id): id is string => Boolean(id))
        : selectedAiMessage?.compactId
          ? [selectedAiMessage.compactId]
          : [];
  const hydrateCompactActivityEntry = useCockpitActivityHydration({
    sessionId: livePiRpcSessionId,
    sessionPath: inspectionSessionPath,
    compactIds: selectedCompactIds,
  });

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
        durableSessionPath={inspectionSessionPath}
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
        contextComposition={contextComposition}
        piRpcActivityLog={piRpcActivityLog}
        activityAvailable={activityAvailable}
        activityRange={activityRange}
        piSessionStatusSnapshot={piSessionStatusSnapshot}
        responseMeasurement={responseMeasurement}
        timing={timing}
        timingIdentity={timingIdentity}
        timingBoundary={timingBoundary}
        aiSessionContext={aiSessionContext}
        workspaceRoot={workspaceRoot}
        onOpenReadFile={handleReadFileOpen}
        onInspectTool={handleInspectTool}
      />
    );
  }

  function renderDetailsTab() {
    if (!task) {
      return (
        <EmptyState
          title="No live task details"
          body="Details appear once the live AI session is associated with a task."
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
          onResumeDispatcher={(nextTask) => resumeDetailsDispatcher(nextTask)}
          dispatcherSaving={dispatcherSaving}
          dispatcherError={dispatcherError}
          liveCockpitSessionIds={liveCockpitSessionIds}
          ciMonitorRecord={ciMonitorRecordsByTaskPath[cockpitKanbanCard.task.path]}
        />
      </div>
    );
  }

  function renderActiveTab() {
    switch (activeCockpitTab) {
      case "session":
        return null;
      case "checklist":
        return (
          <TaskCockpitChecklistTab
            task={task}
            tab={checklistTab}
            content={checklistContent}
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
            proposalAction={frictionProposalAction}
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
      case "smoke-screenshots":
        return (
          <SmokeScreenshots
            workspaceRoot={workspaceRoot}
            taskPath={cockpitTaskPath}
            metadata={smokeMetadata}
            sessionKey={JSON.stringify([liveCockpitSessionId, livePiRpcSessionId])}
            selectedName={selectedSmokeName}
            onSelected={(name) => {
              if (
                liveCockpitSessionId === null ||
                !livePiRpcSessionId ||
                !workspaceRoot ||
                !cockpitTaskPath
              )
                return;
              dispatch(
                chooseSmokeScreenshot({
                  cockpitSessionId: liveCockpitSessionId,
                  rpcSessionId: livePiRpcSessionId,
                  workspaceRoot,
                  taskPath: cockpitTaskPath,
                  name,
                }),
              );
            }}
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
            diffPreview={diffPreview}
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
        sessionControl={
          livePiRpcSessionId && liveCockpitSessionId != null ? (
            <SessionToolBoundaryGuard
              sessionId={livePiRpcSessionId}
              cockpitSessionId={liveCockpitSessionId}
            />
          ) : null
        }
        kanbanLaneTitle={cockpitKanbanCard ? getKanbanLaneTitle(cockpitKanbanCard.laneId) : null}
      />

      <TaskCockpitTabs
        activeTab={activeCockpitTab}
        hasAssignedTask={Boolean(cockpitTaskPath)}
        hasReadableTechSpec={hasReadableTechSpec}
        frictionBadgeCount={frictionEntryCount}
        smokeBadgeCount={smokeMetadata.files.length}
        checklistProgress={checklistProgress}
        diffBadgeCount={diffEditCount}
        gitBadgeCount={taskGitStateView.changedFileCount}
        onSelectTab={(tabId) => dispatch(cockpitRailPanelSet(tabId))}
      />

      {/* Keep the portal destination stable: tab navigation must not remount
          native disclosures, lazy bodies or questionnaire drafts in Session. */}
      <section
        className="task-cockpit-tab-panel tab-session"
        hidden={activeCockpitTab !== "session"}
        style={activeCockpitTab !== "session" ? { display: "none" } : undefined}
      >
        {renderSessionTab()}
      </section>
      {activeCockpitTab !== "session" && (
        <section className={`task-cockpit-tab-panel tab-${activeCockpitTab}`}>
          {renderActiveTab()}
        </section>
      )}
    </div>
  );
}
