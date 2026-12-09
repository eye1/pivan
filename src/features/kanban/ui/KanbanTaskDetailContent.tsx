import { useAppSelector } from "../../../store/hooks";
import { selectTaskBranchCiResults } from "../../monitoring/state/remoteCiMonitorSelectors";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary } from "../../../types";
import type { KanbanCard } from "../model/kanbanBoard";
import { useTaskGitInventory } from "../../git/hooks/useTaskGitInventory";
import { buildKanbanAutonomyPolicy } from "../model/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot } from "../model/kanbanBranchPr";
import { deriveKanbanBlockerPresentation } from "../model/kanbanBlockerPresentation";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import { deriveSingleCardDispatcherEligibility } from "../index";
import { deriveStartWorkflowEligibility } from "../model/kanbanWorkflow";
import { selectKanbanSessionPaths } from "../state/kanbanSessionSelectors";
import { TaskResourceSection } from "./TaskResourceSection";
import { TaskBriefSection, TaskGeneralInfoSection } from "./TaskDetailOverviewSections";
import { TaskDetailPullRequestCiSection } from "./TaskDetailPullRequestCiSection";
import { TaskDetailBranchContextSection } from "./TaskDetailBranchContextSection";
import { TaskDetailFilesSection } from "./TaskDetailFilesSection";
import { TaskDetailEvidenceSection } from "./TaskDetailEvidenceSection";
import { TaskDetailRawTransitions } from "./TaskDetailRawTransitions";
import { selectPullRequestStateChecks } from "../state/pullRequestStateSlice";
import { shouldCheckRecordedPullRequests } from "../model/prDeliveryFeedback";
import type { ResumeDispatcherHandler } from "./kanbanBoardUi";

type KanbanTaskDetailContentMode = "kanban" | "cockpit";

export type KanbanTaskDetailContentProps = {
  card: KanbanCard;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onResumeDispatcher?: ResumeDispatcherHandler;
  dispatcherSaving?: boolean;
  dispatcherError?: string | null;
  liveCockpitSessionIds?: number[];
  localResumeSessionPath?: string | null;
  ciMonitorRecord?: CiMonitorRecord;
  mode?: KanbanTaskDetailContentMode;
  className?: string;
};

export function KanbanTaskDetailContent({
  card,
  onOpenArtifact,
  onResumeDispatcher,
  dispatcherSaving = false,
  dispatcherError = null,
  liveCockpitSessionIds,
  localResumeSessionPath = null,
  ciMonitorRecord,
  mode = "kanban",
  className,
}: KanbanTaskDetailContentProps) {
  const task = card.task;
  const checkedResults = useAppSelector((state) => selectTaskBranchCiResults(state, task.path));
  const metadata = card.metadata;
  const repositoryDisplay = metadata;
  const { inventory, refresh, refreshing, resourceInventory, refreshResources } =
    useTaskGitInventory(
      task.path,
      JSON.stringify(
        (repositoryDisplay?.repositories ?? []).map(({ name, featureBranch }) => ({
          name,
          featureBranch,
        })),
      ),
    );
  const branchPr = buildKanbanBranchPrSnapshot(repositoryDisplay, inventory.statuses, {
    ...inventory,
    retainObserved: true,
  });
  const hasRecordedPullRequests = branchPr.repositoryRecords.some(
    (repo) => repo.pullRequests.length > 0,
  );
  const autonomy = buildKanbanAutonomyPolicy({
    metadata,
    laneId: card.laneId,
    branchPr,
  });
  const workflowEligibility = deriveStartWorkflowEligibility(task);
  const dispatcherEligibility = deriveSingleCardDispatcherEligibility(task);
  const scheduler = metadata?.scheduler ?? null;
  const mapping = useAppSelector((state) => state.harness.piRpcSessionIdByCockpitId);
  const sessionPaths = useAppSelector(selectKanbanSessionPaths);
  const prChecks = useAppSelector(selectPullRequestStateChecks);
  const traceability = deriveKanbanSessionTraceability(
    task,
    liveCockpitSessionIds ?? [],
    {
      localSessionPath: localResumeSessionPath,
    },
    mapping,
    sessionPaths,
  );
  const canResumeTask = Boolean(
    onResumeDispatcher && !dispatcherSaving && traceability.resumeAvailable,
  );
  const nextActionText = metadata?.handoffNextAction ?? card.nextAction;
  const blockerPresentation = deriveKanbanBlockerPresentation({
    workflowEligibilityReasons: !metadata ? workflowEligibility.reasons : [],
    dispatcherEligibilityReasons:
      metadata?.modeType === "Dispatcher-managed" ? dispatcherEligibility.reasons : [],
    autonomyGates: autonomy.gates,
    metadataWarnings: task.kanbanReadWarnings ?? [],
  });
  const blockerItems = blockerPresentation.actionableBlockers;
  const scrollClassName = [
    "kanban-detail-scroll",
    "kanban-detail-content",
    `kanban-detail-content-${mode}`,
    className,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div
      className={scrollClassName}
      aria-label={mode === "cockpit" ? "Cockpit task detail content" : "Kanban task detail content"}
    >
      <TaskBriefSection
        card={card}
        scheduler={scheduler}
        liveCockpitSessionIds={liveCockpitSessionIds}
        localResumeSessionPath={localResumeSessionPath}
        ciMonitorRecord={ciMonitorRecord}
      />
      <TaskDetailPullRequestCiSection
        taskId={task.id}
        repositoryRecords={branchPr.repositoryRecords}
        hasRecordedPullRequests={hasRecordedPullRequests}
        ciMonitorRecord={ciMonitorRecord}
        checkedResults={checkedResults}
        prChecks={shouldCheckRecordedPullRequests(task) ? prChecks : undefined}
        remoteCi={metadata?.remoteCi}
      />
      <TaskGeneralInfoSection
        task={task}
        metadata={metadata}
        scheduler={scheduler}
        traceability={traceability}
        nextActionText={nextActionText}
        blockerItems={blockerItems}
        canResumeTask={canResumeTask}
        onResumeDispatcher={onResumeDispatcher}
        dispatcherError={dispatcherError}
      />

      <TaskResourceSection
        key={task.path}
        task={task}
        repositories={metadata?.repositories ?? []}
        inventory={resourceInventory}
        onRefreshInventory={refreshResources}
      />

      <TaskDetailBranchContextSection
        repositoryRecords={branchPr.repositoryRecords}
        inventory={inventory}
        refresh={refresh}
        refreshing={refreshing}
      />
      <TaskDetailFilesSection
        task={task}
        hasMetadata={Boolean(metadata)}
        onOpenArtifact={onOpenArtifact}
      />
      <TaskDetailEvidenceSection
        evidence={metadata?.handoffEvidence}
        fallback={scheduler?.lastOutcome}
      />
      <TaskDetailRawTransitions
        transitions={metadata?.transitions}
        warnings={task.kanbanReadWarnings}
        storedNotes={metadata?.warnings}
      />
    </div>
  );
}
