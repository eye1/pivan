import type { KanbanTask as TaskSummary } from "../domain/runContract";
import {
  evaluateDispatcherEligibility,
  type KanbanEligibilityInput,
  type KanbanSchedulerEligibility,
} from "../domain/index";
import { deriveStartWorkflowEligibility } from "./kanbanWorkflow";
import type { KanbanSessionTraceability } from "./kanbanScheduler";

export function deriveSingleCardDispatcherEligibility(
  task: TaskSummary,
): KanbanSchedulerEligibility {
  const metadata = task.kanban;
  const input: KanbanEligibilityInput = {
    taskCreationState: task.taskCreationState,
    statusText: task.statusText,
    kanban: metadata
      ? {
          modeType: metadata.modeType,
          autonomyLevel: metadata.autonomyLevel,
          currentLane: metadata.currentLane,
          guardrails: metadata.guardrails,
          scheduler: metadata.scheduler
            ? {
                runState: metadata.scheduler.runState,
                runId: metadata.scheduler.runId,
                attempt: metadata.scheduler.attempt,
                stopRequested: metadata.scheduler.stopRequested,
                pauseRequested: metadata.scheduler.pauseRequested,
              }
            : metadata.scheduler,
        }
      : metadata,
  };
  return evaluateDispatcherEligibility(input);
}

export function canShowKanbanCardStart(
  task: Parameters<typeof deriveStartWorkflowEligibility>[0],
  traceability: Pick<KanbanSessionTraceability, "liveLinkedSession" | "resumeAvailable">,
): boolean {
  if (traceability.liveLinkedSession || traceability.resumeAvailable) return false;
  if (!task.kanban) return deriveStartWorkflowEligibility(task).eligible;
  return (
    task.kanban.modeType === "Dispatcher-managed" &&
    deriveSingleCardDispatcherEligibility(task).eligible
  );
}
