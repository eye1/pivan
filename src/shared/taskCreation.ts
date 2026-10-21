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

export function canReviewTaskProposal(task: {
  statusText?: string | null;
  kanban?: { schemaVersion: number; warnings: readonly string[] } | null;
}) {
  return (
    isProposedTask(task) &&
    (!task.kanban || (task.kanban.schemaVersion === 1 && task.kanban.warnings.length === 0))
  );
}

export function taskProposalNotApprovedReason() {
  return "Task proposal is awaiting operator approval/finalization before it can be started.";
}

export function proposedTaskReviewNextAction() {
  return "Review the proposal; explicit approval/finalization and implementation Start remain separate.";
}

export function taskCreationNotFinalizedReason() {
  return "Task creation is not finalized; wait for full ticket expansion before starting it.";
}
