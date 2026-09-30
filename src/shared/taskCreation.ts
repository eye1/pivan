/** Shared pure creation/proposal-state contract; absent/legacy state remains finalized. */
export function isTaskCreationFinalized(task: { taskCreationState?: string | null }) {
  return task.taskCreationState !== "creating";
}

function normalizedTaskStatus(task: { statusText?: string | null }) {
  return task.statusText?.trim().toLowerCase() ?? "";
}

export function isProposedTask(task: { statusText?: string | null }) {
  const status = normalizedTaskStatus(task);
  return status.startsWith("🔵") || status.includes("proposed");
}

export function isTaskVisibleInKanbanCards(task: {
  statusText?: string | null;
  taskCreationState?: string | null;
}) {
  return isTaskCreationFinalized(task) || isProposedTask(task);
}

export function taskCreationNotFinalizedReason() {
  return "Task creation is not finalized; wait for full ticket expansion before starting it.";
}

export function taskProposalNotApprovedReason() {
  return "Task proposal is awaiting operator approval/finalization before it can be started.";
}
