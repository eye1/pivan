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

export function proposedTaskApprovalNextAction() {
  return "Review the proposal approval gate for Target layer + Cost estimate; approved proposals become regular Not started tasks before implementation.";
}

export function proposedTaskApprovalControlLabel() {
  return "Review proposal";
}

function epicFromTaskPath(taskPath: string) {
  return taskPath.match(/\/epics\/([^/]+)\//)?.[1] ?? "unknown epic";
}

type ProposedTaskApprovalPromptTask = {
  id: string;
  slug: string;
  path: string;
  statusText?: string | null;
  taskCreationState?: string | null;
};

type ProposedTaskApprovalPromptWorkspace = { root: string };

function taskTitle(task: Pick<ProposedTaskApprovalPromptTask, "id" | "slug">) {
  return `${task.id} — ${task.slug}`;
}

export function buildProposedTaskApprovalPrompt({
  workspace,
  task,
}: {
  workspace: ProposedTaskApprovalPromptWorkspace;
  task: ProposedTaskApprovalPromptTask;
}) {
  const epic = epicFromTaskPath(task.path);
  return `You are the Pivan proposal-approval session for ${taskTitle(task)}.

Workspace: ${workspace.root}
Task path: ${task.path}
Epic: ${epic}
Status: ${task.statusText ?? "unknown"}
Task creation state: ${task.taskCreationState ?? "unknown"}

Purpose:
- Review this proposed ticket only. Do not implement it.
- A Kanban approval action does not approve the proposal, start implementation, register successors, or call normal dispatcher Start/task-start.
- Follow AGENTS.md and the canonical Pivan task workflow. Read .agents/skills/rh-task/SKILL.md and .agents/skills/rh-task/task-state.md first. If the task is an E0001 proposed stub, read .agents/skills/rh-task/e0001-proposals.md before acting.

Required proposal approval flow:
1. Read the proposed task's checklist.md, plan.md, and trace.md.
2. Present the recorded Target layer and Cost estimate from plan.md truthfully. If either is missing, say what is missing and stop for operator input instead of finalizing.
3. Ask the operator to approve both Target layer and Cost estimate in one explicit response.
4. Only after explicit operator approval, finalize the proposal according to canonical E0001 rules: update the task from 🔵 Proposed / creating to a regular 🟡 Not started finalized task, verify/sync task state, and record evidence.
5. Stop after approval/finalization work. Implementation remains a later, separate normal Start from Kanban.

Forbidden actions in this approval session:
- Do not run pivan-harness task-start or any Kanban dispatcher Start for this proposed task.
- Do not mark approval granted merely because this session was launched.
- Do not implement the proposed task, create a feature branch for the proposal's implementation, merge, deploy, or mutate production.
- Do not bypass the Target layer + Cost estimate approval gate.

Begin by reading the required workspace/task files and reporting the proposal facts for operator approval.`;
}
