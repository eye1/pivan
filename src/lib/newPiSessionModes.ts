import type { EpicSummary } from "../types";

export type NewPiSessionMode = "plain" | "resume" | "epic-assistant";

export function buildEpicAssistantPiSessionLabel(epic: Pick<EpicSummary, "id" | "slug">): string {
  return `Epic assistant · ${epic.id} · ${epic.slug}`;
}

export function buildEpicAssistantPiSessionName(epic: Pick<EpicSummary, "id" | "slug">): string {
  return `Epic assistant ${epic.id} ${epic.slug}`.slice(0, 120);
}

export function buildEpicAssistantPrompt({
  epic,
  workspaceRoot,
}: {
  epic: Pick<EpicSummary, "id" | "slug" | "path" | "statusText">;
  workspaceRoot: string | null | undefined;
}): string {
  const reposPath = `${epic.path}/repos.md`;
  return [
    `You are a long-lived Pivan epic assistant focused on ${epic.id} — ${epic.slug}.`,
    "",
    "Follow AGENTS.md and the canonical Pivan task workflow at all times. This session is for epic-level assistance, analysis, task creation/switching, and implementation only when the operator directs it and normal Pivan policy allows it.",
    "",
    "Selected epic context:",
    `- Workspace root: ${workspaceRoot || "not loaded"}`,
    `- Epic: ${epic.id} — ${epic.slug}`,
    `- Epic path: ${epic.path}`,
    `- Epic status: ${epic.statusText || "unknown"}`,
    `- Read first for this focus: ${epic.path}/epic.md and ${reposPath} when present.`,
    "",
    "Operating rules:",
    "- Do not invent a separate workflow; use the canonical Pivan task/epic workflow and task-state files.",
    "- Create, activate, switch, implement, validate, PR, merge, deploy, or close tasks only under normal Pivan gates and explicit operator direction.",
    "- Preserve ticket boundaries: durable source/docs/config/task-state changes require an approved/active task before editing.",
    "- Preserve worktree, branch, PR, validation, smoke, release-note, failed-guardrail, protected-branch, deploy/release, and HITL policies.",
    "- Do not bypass task creation, task-state updates, validation/smoke evidence, PR review/CI checks, or operator gates.",
    "- When asked to act on a task, read its active checklist/plan/trace first, then continue from canonical state.",
    "",
    "First step: acknowledge the epic focus, read the selected epic context, summarize current epic options, and wait for the operator's next direction unless they already gave a concrete task command.",
  ].join("\n");
}
