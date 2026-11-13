/** Shared pure creation/legacy-proposal contract; absent creation state remains finalized.
 * Proposed recognition/review is retained only for historical inputs, never new intake.
 */
export function isTaskCreationFinalized(task: { taskCreationState?: string | null }) {
  return task.taskCreationState !== "creating";
}

export function isProposedTask(task: { statusText?: string | null }) {
  return /^(?:🔵\s*)?proposed$/i.test(task.statusText?.trim() ?? "");
}

export function isTaskVisibleInKanbanCards(task: {
  statusText?: string | null;
  taskCreationState?: string | null;
}) {
  return isTaskCreationFinalized(task) || isProposedTask(task);
}

export function taskProposalNotApprovedReason() {
  return "Task proposal is awaiting operator approval/finalization before it can be started.";
}

export function proposedTaskReviewNextAction() {
  return "Historical proposed ticket; it cannot be started. Create new work as an ordinary task.";
}

export function taskCreationNotFinalizedReason() {
  return "Task creation is not finalized; wait for full ticket expansion before starting it.";
}
