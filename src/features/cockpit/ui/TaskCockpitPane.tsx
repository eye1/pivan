import { useCallback, useMemo, useRef, useState, type ComponentProps } from "react";
import { useCockpitDiffRoot } from "../hooks/useCockpitDiffRoot";
import { useCockpitAutoSelect } from "../hooks/useCockpitAutoSelect";
import { ManualPiSessionDialog } from "../../../components/ManualPiSessionDialog";
import { useCockpitWidgetAnalysisAction } from "../hooks/useCockpitWidgetAnalysisAction";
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
  selectCockpitDiffFilters,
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
import { selectCockpitDiffSelection } from "../state/sessionsSelectors";
import { openTaskArtifactForTask } from "../../editor/commands";
import { resumeKanbanSchedulerDispatcher } from "../../kanban/state/kanbanThunks";
import { revealFileInProjectBrowser } from "../../workspace";
import {
  cockpitAiActivityCategoryEnabledSet,
  cockpitAiToolGroupEnabledSet,
  cockpitDiffCategoryToggled,
  cockpitRailPanelSet,
} from "../../../store/slices/uiPrefsSlice";
import { agentDiffTabOpened } from "../../editor/state/tabsSlice";
import type { TaskSummary } from "../../../types";
import { findTaskForPath } from "../../workspace/model/project-tree";
import { deriveKanbanCards, getKanbanLaneTitle } from "../../kanban/model/kanbanBoard";
import { EmptyState } from "../../../sharedComponents";
import { CockpitAiTracePane } from "./CockpitAiTracePane";
import { createPiMarkdownFileReferenceResolver } from "../../session-interaction/domain/piMarkdown";
import { CockpitGeneralWidgets } from "./CockpitGeneralWidgets";
import { useContextComposition } from "../../session-interaction/hooks/useContextComposition";
import { KanbanTaskDetailContent } from "../../kanban/ui/KanbanTaskDetailContent";
import { PiSessionHarnessDock } from "../../../surfaces/PiSessionPanel";
import { deriveAiSessionContext } from "../../../shared/aiSessionContext";
import type { AiActivityMessageCategory } from "../domain/aiActivityBrowser";
import type { CockpitAiToolGroup } from "../../../shared/cockpitAiToolGroups";
import { selectIsLoadingAllReposGitStatus } from "../../git/state/gitSelectors";
import { selectCiMonitorRecordsByTaskPath } from "../../monitoring/state/ciMonitorSelectors";
import {
  TaskCockpitChecklistTab,
  TaskCockpitFrictionTab,
  TaskCockpitPlanTab,
  TaskCockpitTechSpecTab,
  TaskCockpitTraceTab,
} from "./TaskCockpitArtifactPanes";
import { SmokeScreenshots } from "./SmokeScreenshots";
import { selectSmokeScreenshotSelection } from "../../../store/selectors/uiPrefsSelectors";
import { chooseSmokeScreenshot } from "../../../store/thunks/smokeScreenshotThunks";
import { useSmokeScreenshotList } from "../hooks/useSmokeScreenshotList";
import { TaskCockpitDiffTab } from "./TaskCockpitDiffTab";
import { TaskCockpitGitStateTab, type GitOpeningFocus } from "./TaskCockpitGitStateTab";
import { useTaskComparisons } from "../../git/hooks/useTaskGitInventory";
import { TaskCockpitHeader, TaskCockpitTabs } from "./TaskCockpitShell";
import { SessionToolBoundaryGuard } from "../../session-interaction/ui/SessionToolBoundaryGuard";
import {
  deriveCockpitTabAvailability,
  resolveActiveCockpitTab,
  type CockpitTabId,
} from "../domain/taskCockpitShell";
import {
  buildTaskGitStateView,
  taskComparisonBadge,
  taskComparisonRoots,
  taskHasRecordedFeatureBranch,
} from "../../git/domain/taskGitState";

// This stable gesture needs dispatch, not the Pane's catalog/activity render scope.
function useAiActivityCategoryChange() {
  const dispatch = useAppDispatch();
  return useCallback(
    (category: AiActivityMessageCategory, enabled: boolean) => {
      dispatch(cockpitAiActivityCategoryEnabledSet({ category, enabled }));
    },
    [dispatch],
  );
}

function useAiToolGroupChange() {
  const dispatch = useAppDispatch();
  return useCallback(
    (group: CockpitAiToolGroup, enabled: boolean) => {
      dispatch(cockpitAiToolGroupEnabledSet({ group, enabled }));
    },
    [dispatch],
  );
}

// TaskCockpitPane — main live cockpit surface.
// T129: the cockpit is a selected-task tabbed workspace. Checklist, trace,
// friction, plan, tech spec, diff, and general session context live inside cockpit tabs.

const NO_COMPARISON_ROOTS: ReturnType<typeof taskComparisonRoots> = [];

function RetainedGitPanel({
  associationKey,
  ...props
}: ComponentProps<typeof TaskCockpitGitStateTab> & { associationKey: string }) {
  const active = props.active ?? true;
  // Preserve the one-shot opening across association-driven panel remounts.
  const openingFocus = useRef<GitOpeningFocus>({ active: false, pending: false });
  const [opened, setOpened] = useState(active);
  // A one-way lazy mount per task; association changes remount the inner panel.
  if (active && !opened) setOpened(true);
  if (!active && !opened) return null;
  return (
    <section
      className="task-cockpit-tab-panel tab-git"
      hidden={!active}
      style={!active ? { display: "none" } : undefined}
    >
      <TaskCockpitGitStateTab key={associationKey} {...props} openingFocusRef={openingFocus} />
    </section>
  );
}

export function TaskCockpitPane() {
  const dispatch = useAppDispatch();
  const { canOpenPiSession, openPiSession } = usePiSessionShell();
  const frictionProposalAction = useCockpitFrictionProposalAction({
    canOpenPiSession,
    openPiSession,
  });
  const widgetAnalysisAction = useCockpitWidgetAnalysisAction({ canOpenPiSession, openPiSession });
  const cockpitTaskPath = useAppSelector(selectCockpitTaskPath);
  const cockpitIsPlanning = useAppSelector(selectCockpitIsPlanning);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const allReposGitStatus = useAppSelector((state) => state.git.inventory.statuses);
  const isLoadingAllReposGitStatus = useAppSelector(selectIsLoadingAllReposGitStatus);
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
    traceEntryCount,
    frictionContentState,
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
  const workspaceRoot = workspace?.root ?? null;
  const smokeMetadata = useSmokeScreenshotList(workspaceRoot, cockpitTaskPath);
  const hasTaskFeatureBranch = taskHasRecordedFeatureBranch(cockpitKanbanCard?.task.kanban);
  const tabAvailability = deriveCockpitTabAvailability({
    activePanel: activeCockpitRailPanel,
    hasReadableTechSpec,
    hasTaskFeatureBranch,
    friction: frictionContentState,
    smoke: !smokeMetadata.known
      ? "unknown"
      : smokeMetadata.files.length > 0
        ? "has-content"
        : "empty",
  });
  const activeCockpitTab: CockpitTabId = resolveActiveCockpitTab(
    activeCockpitRailPanel,
    tabAvailability,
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
  const diffRoot = useCockpitDiffRoot(workspace?.root ?? null);
  const diffFilters = useAppSelector(selectCockpitDiffFilters);
  const cockpitSessionFiles = useAppSelector((state) =>
    selectCockpitSessionFiles(state, diffRoot.root),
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
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);
  const smokeSelection = useAppSelector((state) =>
    selectSmokeScreenshotSelection(
      state,
      liveCockpitSessionId,
      livePiRpcSessionId,
      workspaceRoot,
      cockpitTaskPath,
    ),
  );
  const taskGitStateView = useMemo(
    () =>
      buildTaskGitStateView(
        cockpitKanbanCard?.task.kanban ?? null,
        allReposGitStatus,
        isLoadingAllReposGitStatus,
      ),
    [allReposGitStatus, cockpitKanbanCard?.task.kanban, isLoadingAllReposGitStatus],
  );
  // Without a recorded feature branch Git is not offered, so no comparison work is activated.
  const comparisonRoots = useMemo(
    () =>
      hasTaskFeatureBranch
        ? taskComparisonRoots(cockpitKanbanCard?.task.kanban, allReposGitStatus)
        : NO_COMPARISON_ROOTS,
    [hasTaskFeatureBranch, cockpitKanbanCard?.task.kanban, allReposGitStatus],
  );
  const comparison = useTaskComparisons(
    hasTaskFeatureBranch ? (cockpitTaskPath ?? "") : "",
    comparisonRoots,
    Boolean(cockpitTaskPath && comparisonRoots.length),
    activeCockpitTab === "git",
  );
  const gitBadge = taskComparisonBadge(
    cockpitKanbanCard?.task.kanban,
    comparisonRoots,
    comparison.context,
    taskGitStateView.status === "loading",
  );
  const gitPanelKey = JSON.stringify([workspaceRoot, cockpitTaskPath]);
  const gitAssociationKey = JSON.stringify(
    [...comparisonRoots].sort((a, b) => a.root.localeCompare(b.root)),
  );
  const aiSessionContext = useMemo(
    () => deriveAiSessionContext(piRpcActivityLog),
    [piRpcActivityLog],
  );
  const handleAiActivityCategoryEnabledChange = useAiActivityCategoryChange();
  const handleAiToolGroupChange = useAiToolGroupChange();
  const cockpitAiToolGroups = useAppSelector((s: RootState) => s.uiPrefs.cockpitAiToolGroups);

  const {
    aiActivityBrowser,
    aiActivityEnabledCategories,
    setAiActivityCategoryEnabled,
    aiToolGroupsEnabled,
    aiToolGroupCounts,
    setAiToolGroupEnabled,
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
    enabledToolGroups: cockpitAiToolGroups,
    onToolGroupChange: handleAiToolGroupChange,
  });

  useCockpitAutoSelect(liveCockpitSessionId, cockpitSessionFiles, diffRoot.status !== "loading");

  const { handleInspectTool, handleReadFileOpen, handleMarkdownLinkClick, selectDiff } =
    useCockpitCommands({
      livePiRpcSessionId,
      liveCockpitSessionId,
      inspectionSessionPath,
      inspectionActivityGeneration,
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
        aiToolGroupsEnabled={aiToolGroupsEnabled}
        aiToolGroupCounts={aiToolGroupCounts}
        setAiToolGroupEnabled={setAiToolGroupEnabled}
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
        analysisAction={widgetAnalysisAction}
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
            selectedName={smokeSelection?.name ?? null}
            presentation={smokeSelection ? (smokeSelection.presentation ?? "detail") : "gallery"}
            onSelected={(name, presentation) => {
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
                  presentation,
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
            selected={cockpitDiffSelection}
            filters={diffFilters}
            rootStatus={diffRoot.status}
            workspaceRoot={workspaceRoot}
            onCategoryToggle={(category) => dispatch(cockpitDiffCategoryToggled(category))}
            onSelect={selectDiff}
            onRevealFile={(filePath) => dispatch(revealFileInProjectBrowser({ filePath }))}
            onOpenAgentDiffTab={(path, edits) => dispatch(agentDiffTabOpened({ path, edits }))}
          />
        );
      case "git":
        return null; // Lazily mounted stable panel below retains same-context review mechanics.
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
      {widgetAnalysisAction.confirmation && (
        <ManualPiSessionDialog
          key={widgetAnalysisAction.confirmation.requestId}
          {...widgetAnalysisAction.confirmation}
        />
      )}
      {frictionProposalAction.confirmation && (
        <ManualPiSessionDialog
          key={frictionProposalAction.confirmation.requestId}
          {...frictionProposalAction.confirmation}
        />
      )}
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
        tabAvailability={tabAvailability}
        frictionBadgeCount={frictionEntryCount}
        traceBadgeCount={traceEntryCount}
        smokeBadgeCount={smokeMetadata.files.length}
        checklistProgress={checklistProgress}
        diffBadgeCount={cockpitSessionFiles.length}
        gitBadgeCount={gitBadge}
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
      {hasTaskFeatureBranch && (
        <RetainedGitPanel
          key={gitPanelKey}
          associationKey={gitAssociationKey}
          view={taskGitStateView}
          taskPath={cockpitTaskPath ?? ""}
          roots={comparisonRoots}
          comparison={comparison}
          active={activeCockpitTab === "git"}
          onRevealFile={(file) => dispatch(revealFileInProjectBrowser({ filePath: file.path }))}
        />
      )}
      {activeCockpitTab !== "session" && activeCockpitTab !== "git" && (
        <section className={`task-cockpit-tab-panel tab-${activeCockpitTab}`}>
          {renderActiveTab()}
        </section>
      )}
    </div>
  );
}
