import { useAppSelector } from "../../../store/hooks";
import { isCancelledTask, isDoneTask } from "../../../parsers/status-helpers";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary } from "../../../types";
import type { KanbanCard } from "../model/kanbanBoard";
import { useTaskGitInventory } from "../../git/hooks/useTaskGitInventory";
import { buildKanbanAutonomyPolicy } from "../model/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot } from "../model/kanbanBranchPr";
import { deriveKanbanBlockerPresentation } from "../model/kanbanBlockerPresentation";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import { gitContextFailure, projectTaskDetails } from "../model/taskDetailPresentation";
import { deriveSingleCardDispatcherEligibility } from "../index";
import { deriveStartWorkflowEligibility } from "../model/kanbanWorkflow";
import { selectKanbanSessionPaths } from "../state/kanbanSessionSelectors";
import { useTaskSessions } from "../hooks/useTaskSessions";
import { TaskSessionSection } from "./TaskSessionSection";
import { TaskResultSection } from "./TaskResultSection";
import { TaskDetailIndicators, type TaskIndicator } from "./TaskDetailIndicators";
import { TaskResourceSection } from "./TaskResourceSection";
import {
  TaskBriefSection,
  TaskExecutionFields,
  TaskGeneralInfoSection,
} from "./TaskDetailOverviewSections";
import { AiSessionResume } from "./KanbanAiSessionField";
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
  onOpenIndicator?: (indicator: TaskIndicator) => boolean;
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
  onOpenIndicator,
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
  const finished = isDoneTask(task);
  const cancelled = isCancelledTask(task);
  const sessions = useTaskSessions(task.path);
  const sessionSection = <TaskSessionSection result={sessions} showReviewed={!finished} />;
  const handoff = sessions.status === "ready" ? sessions.facts.handoff : undefined;
  const reviewed =
    sessions.status === "ready"
      ? sessions.facts.reviewed
      : sessions.status === "unavailable"
        ? "unknown"
        : undefined;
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
  const details = projectTaskDetails(card, traceability.reason);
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

  const generalProps = {
    task,
    general: details.general,
    traceability,
    blockerItems,
    canResumeTask,
    onResumeDispatcher,
    dispatcherError,
  };
  const resourceProps = {
    task,
    repositories: metadata?.repositories ?? [],
    inventory: resourceInventory,
    onRefreshInventory: refreshResources,
  };
  const resumeSession = (
    <AiSessionResume
      sessionPath={scheduler?.piSessionPath}
      sessionName={scheduler?.piSessionName}
      reasonId={`kanban-ai-session-resume-reason-${task.id}`}
    />
  );
  const technicalSections = (
    <>
      <TaskDetailBranchContextSection
        repositoryRecords={branchPr.repositoryRecords}
        inventory={inventory}
        refresh={refresh}
        refreshing={refreshing}
        showFailure={!finished}
      />
      <TaskDetailFilesSection
        task={task}
        hasMetadata={Boolean(metadata)}
        onOpenArtifact={onOpenArtifact}
      />
      <TaskDetailEvidenceSection {...details.evidence} />
      <TaskDetailRawTransitions
        transitions={metadata?.transitions}
        warnings={finished ? undefined : task.kanbanReadWarnings}
        storedNotes={finished ? undefined : metadata?.warnings}
      />
    </>
  );
  const recordedWarnings = [
    ...(task.kanbanReadWarnings ?? []),
    ...[gitContextFailure(inventory)].filter((failure) => failure !== null),
  ];

  return (
    <div
      className={scrollClassName}
      aria-label={mode === "cockpit" ? "Cockpit task detail content" : "Kanban task detail content"}
    >
      <TaskBriefSection card={card} brief={details.brief}>
        {!finished && sessionSection}
      </TaskBriefSection>
      {finished && handoff && (
        <TaskResultSection
          task={task}
          handoff={handoff}
          status={cancelled ? "cancelled" : "done"}
          mode={mode}
        />
      )}
      {finished && (
        <TaskDetailIndicators
          task={task}
          reviewed={reviewed}
          cancelled={cancelled}
          onOpen={(indicator) => {
            if (!onOpenIndicator?.(indicator)) onOpenArtifact(task, `${indicator}.md`);
          }}
        />
      )}
      {finished && sessionSection}
      <TaskDetailPullRequestCiSection
        key={`pr-ci:${task.path}`}
        taskId={task.id}
        repositoryRecords={branchPr.repositoryRecords}
        hasRecordedPullRequests={hasRecordedPullRequests}
        ciMonitorRecord={ciMonitorRecord}
        prChecks={shouldCheckRecordedPullRequests(task) ? prChecks : undefined}
        remoteCi={metadata?.remoteCi}
      />
      {finished ? (
        <TaskResourceSection
          key={task.path}
          {...resourceProps}
          renderWithFailures={(resources, failures) => (
            <>
              <TaskGeneralInfoSection
                {...generalProps}
                resumeSession={scheduler?.piSessionPath ? resumeSession : undefined}
                warnings={[...new Set([...recordedWarnings, ...failures])]}
                storedNotes={metadata?.warnings}
              />
              <details className="kanban-detail-section kanban-technical-details">
                <summary>Technical details</summary>
                <div className="kanban-detail-section" role="group" aria-label="Execution fields">
                  <TaskExecutionFields general={details.general} />
                </div>
                {resources}
                {technicalSections}
              </details>
            </>
          )}
        />
      ) : (
        <>
          <TaskGeneralInfoSection
            {...generalProps}
            technicalFields={
              <TaskExecutionFields general={details.general} resumeSession={resumeSession} />
            }
          />
          <TaskResourceSection key={task.path} {...resourceProps} />
          {technicalSections}
        </>
      )}
    </div>
  );
}
