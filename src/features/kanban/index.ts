import type { KanbanTask as TaskSummary } from "./domain/runContract";
import {
  evaluateDispatcherEligibility,
  type KanbanEligibilityInput,
  type KanbanSchedulerEligibility,
} from "./domain/index";

/** Outer DTO adapter. Do not move mixed TaskSummary/wire types into domain. */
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
