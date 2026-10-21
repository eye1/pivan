import type { TaskSummary } from "../../../types";
import { canReviewTaskProposal } from "../../../shared/taskCreation";

export function proposalReviewContext(workspaceRoot: string, task: TaskSummary) {
  const root = workspaceRoot.replace(/\/$/, "");
  const relative = task.path.slice(root.length);
  const match = /^\/epics\/(E\d+-[^/]+)\/(T\d+-[^/]+)$/.exec(relative);
  if (
    !root ||
    !task.path.startsWith(`${root}/`) ||
    !match ||
    match[2] !== `${task.id}-${task.slug}` ||
    [match[1], match[2]].some((segment) => segment === "." || segment === "..") ||
    !canReviewTaskProposal(task)
  ) {
    throw new Error(
      "Proposal is unavailable for review in the selected workspace. Refresh Kanban.",
    );
  }
  return {
    epicId: match[1].split("-")[0],
    epicPath: `${root}/epics/${match[1]}`,
    taskPath: task.path,
  };
}

export function buildProposedTaskReviewPrompt(workspaceRoot: string, task: TaskSummary) {
  const context = proposalReviewContext(workspaceRoot, task);
  return `You are the Pivan legacy Proposed-task review-only session for ${task.id} — ${task.slug}.

Workspace: ${workspaceRoot}
Task path: ${context.taskPath}
Epic: ${context.epicId}

This explicit Review gesture is not approval, finalization, successor consent or implementation Start.
Resolve built-in .agents/skills/<name> references against advertised native Pi locations, with helpers relative to the loaded skill directory; custom skills/plugins remain workspace-relative.
Follow AGENTS.md and the canonical Pivan task workflow. Read .agents/skills/rh-task/SKILL.md and .agents/skills/rh-task/task-state.md, then this exact task's checklist.md, plan.md and trace.md.
Skill/helper prereads follow the runtime/AGENTS guidance-reuse rule: first-use or missing/changed/uncertain guidance needs genuine reads; usable unchanged guidance may be reused across replies, handoffs, replay and actual Resume, preserving selected-workspace registry/ordered plugin provenance. Mutable task/control state still needs fresh checks; reuse never skips sweeps.
Recheck that the task is still Proposed before acting; if it was deleted, approved or changed, stop and report the changed state. Do not activate/lock it as implementation work.
Review and clarify the proposal with the operator. Do not edit status, creation metadata or approval records merely because review was launched or completed.
New Proposed publication is retired. This path inspects only this existing legacy record; it must not originate another proposal or apply its historical ceremony to new intake.
For legacy E0001 proposed stubs, read .agents/skills/rh-task/e0001-proposals.md. Present the recorded Target layer and Cost estimate truthfully; if either is missing, report the gap. Preserve any saved requirement for joint approval in one explicit operator response; retirement grants no approval or automatic conversion.
For other proposals, follow their applicable recorded approval requirements; do not invent approval or waive gates.
Only genuine later operator approval may authorize canonical proposal finalization. Stop after review/approved finalization; implementation remains a separate normal Start.
Do not implement, create an implementation branch, call pivan-harness task-start or dispatcher Start, register/approve successors, merge, deploy, release or mutate production in this review session.
Begin by reading the proposal facts and reporting the decision required from the operator.`;
}
