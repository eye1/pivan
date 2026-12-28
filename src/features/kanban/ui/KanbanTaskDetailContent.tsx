import { useContext } from "react";
import { useAppSelector } from "../../../store/hooks";
import { PiSessionShellContext } from "../../session-launch/hooks/usePiSessionShell";
import { isDoneTask } from "../../../parsers/status-helpers";
import type { CiMonitorRecord } from "../../../shared/monitoring";
import type { TaskSummary } from "../../../types";
import type { KanbanCard } from "../model/kanbanBoard";
import { useTaskGitInventory } from "../../git/hooks/useTaskGitInventory";
import { buildKanbanAutonomyPolicy } from "../model/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot } from "../model/kanbanBranchPr";
import { deriveKanbanBlockerPresentation } from "../model/kanbanBlockerPresentation";
import { deriveKanbanSessionTraceability } from "../model/kanbanScheduler";
import { projectTaskDetails } from "../model/taskDetailPresentation";
import { deriveSingleCardDispatcherEligibility } from "../index";
import { deriveStartWorkflowEligibility } from "../model/kanbanWorkflow";
import { selectKanbanSessionPaths } from "../state/kanbanSessionSelectors";
import { useTaskSessions } from "../hooks/useTaskSessions";
import { TaskSessionSection } from "./TaskSessionSection";
import { TaskResourceSection } from "./TaskResourceSection";
import { TaskBriefSection, TaskGeneralInfoSection } from "./TaskDetailOverviewSections";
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
  const shell = useContext(PiSessionShellContext);
  const finished = isDoneTask(task);
  const sessions = useTaskSessions(task.path);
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
  const resumeSession =
    shell && mode === "cockpit" && (!finished || scheduler?.piSessionPath) ? (
      <AiSessionResume
        sessionPath={scheduler?.piSessionPath}
        sessionName={scheduler?.piSessionName}
        reasonId={`kanban-ai-session-resume-reason-${task.id}`}
      />
    ) : null;
  const generalResumeSession = !finished && resumeSession;
  const details = projectTaskDetails(
    card,
    traceability.reason,
    reviewed,
    Boolean(generalResumeSession),
  );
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
    mode === "cockpit" ? "kanban-detail-content-cockpit" : "kanban-detail-content-kanban",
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
  return (
    <div
      className={scrollClassName}
      aria-label={mode === "cockpit" ? "Cockpit task detail content" : "Kanban task detail content"}
    >
      <TaskBriefSection card={card} brief={details.brief} />
      <TaskDetailPullRequestCiSection
        key={`pr-ci:${task.path}`}
        taskId={task.id}
        sessions={<TaskSessionSection result={sessions} headerAction={finished && resumeSession} />}
        repositoryRecords={branchPr.repositoryRecords}
        ciMonitorRecord={ciMonitorRecord}
        prChecks={shouldCheckRecordedPullRequests(task) ? prChecks : undefined}
        remoteCi={metadata?.remoteCi}
      />
      <TaskGeneralInfoSection {...generalProps} resumeSession={generalResumeSession} />
      <TaskResourceSection key={task.path} {...resourceProps} />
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
      <TaskDetailEvidenceSection {...details.evidence} />
      <TaskDetailRawTransitions
        transitions={metadata?.transitions}
        warnings={task.kanbanReadWarnings}
        storedNotes={metadata?.warnings}
      />
    </div>
  );
}
