import type { TaskSummary } from "../types";
import type { SuccessorSnapshot } from "../services/taskSuccessor";
import { deriveSingleCardDispatcherEligibility } from "../features/kanban";

export function hasSuccessorEvidence(snapshot: SuccessorSnapshot) {
  return Boolean(
    snapshot.enabled ||
    snapshot.successor?.trim() ||
    snapshot.statuses?.length ||
    snapshot.messages?.some((message) => message.trim()),
  );
}

/** Cheap exclusion only. Canonical artifact verification remains native-owned. */
export function isSuccessorCandidate(task: TaskSummary, predecessor: string, root: string) {
  const relative = task.path.startsWith(`${root}/`) ? task.path.slice(root.length + 1) : "";
  const scheduler = task.kanban?.scheduler;
  return (
    task.path !== predecessor &&
    /^epics\/E\d{4}-[A-Za-z0-9_-]+\/T(?!0000)\d{4}-[A-Za-z0-9_-]+$/.test(relative) &&
    task.statusText === "🟡 Not started" &&
    task.taskCreationState === "finalized" &&
    task.hasChecklist &&
    !task.lock &&
    deriveSingleCardDispatcherEligibility(task).eligible &&
    (!scheduler?.runState || scheduler.runState === "idle") &&
    !(scheduler?.attempt && scheduler.attempt > 0) &&
    [
      scheduler?.runId,
      scheduler?.piSession,
      scheduler?.piSessionPath,
      scheduler?.pauseRequested,
      scheduler?.stopRequested,
    ].every((value) => value == null) &&
    !task.kanban?.historicalExecutionEvidence?.length
  );
}
