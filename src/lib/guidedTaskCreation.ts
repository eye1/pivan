import type { EpicSummary, WorkspaceSummary } from "../types";

type GuidedCreateTaskTarget =
  | { mode: "existing"; epicId: string }
  | { mode: "new"; proposedEpicName: string };

export type GuidedCreateTaskIntake = {
  idea: string;
  target: GuidedCreateTaskTarget;
};

export type GuidedCreateTaskValidation = {
  valid: boolean;
  errors: string[];
};

const REQUIRED_CONTRACT = [
  "Target epic: existing E000N-slug, or new-epic name/goal/why/scope",
  "Raw idea plus concise task title/slug candidate",
  "Problem, motivation, and desired outcome",
  "Acceptance criteria or observable done conditions",
  "Scope boundaries and known non-goals",
  "Relevant repos/files/docs/epics/tasks analyzed",
  "Duplicate/overlap check against existing tasks",
  "Implementation constraints from epic/docs/code analysis",
  "Open assumptions explicitly listed and confirmed",
  "Operator confirmation to create the final ticket",
] as const;

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function guidedCreateTaskContract(): readonly string[] {
  return REQUIRED_CONTRACT;
}

export function validateGuidedCreateTaskIntake(
  intake: GuidedCreateTaskIntake,
  workspace: WorkspaceSummary | null,
): GuidedCreateTaskValidation {
  const errors: string[] = [];
  if (!compact(intake.idea)) errors.push("Describe the task idea before starting clarification.");

  const { target } = intake;
  if (target.mode === "existing") {
    const { epicId } = target;
    if (!epicId) {
      errors.push("Select an existing epic or choose new epic.");
    } else if (!workspace?.epics.some((epic) => epic.id === epicId)) {
      errors.push(`Selected epic ${epicId} is not in the current workspace summary.`);
    }
  } else if (!compact(target.proposedEpicName)) {
    errors.push("Name the proposed new epic before starting clarification.");
  }

  return { valid: errors.length === 0, errors };
}

function selectedEpicForIntake(
  intake: GuidedCreateTaskIntake,
  workspace: WorkspaceSummary | null,
): EpicSummary | null {
  const { target } = intake;
  if (target.mode !== "existing") return null;
  return workspace?.epics.find((epic) => epic.id === target.epicId) ?? null;
}

function formatEpic(epic: EpicSummary): string {
  return `- ${epic.id}-${epic.slug} — status: ${epic.statusText ?? "unknown"}; tasks: ${epic.tasks.length}; path: ${epic.path}`;
}

function formatTaskSummary(epic: EpicSummary): string {
  if (epic.tasks.length === 0) return "- No existing tasks listed in workspace summary.";
  return epic.tasks
    .slice(0, 80)
    .map((task) => {
      const parts = [
        `${task.id}-${task.slug}`,
        task.statusText ? `status ${task.statusText}` : null,
        task.progressText ? `progress ${task.progressText}` : null,
        task.goalText ? `goal ${compact(task.goalText).slice(0, 140)}` : null,
      ].filter(Boolean);
      return `- ${parts.join("; ")}`;
    })
    .join("\n");
}

export function buildGuidedCreateTaskPrompt({
  intake,
  workspace,
  now = new Date(),
}: {
  intake: GuidedCreateTaskIntake;
  workspace: WorkspaceSummary;
  now?: Date;
}): string {
  const validation = validateGuidedCreateTaskIntake(intake, workspace);
  if (!validation.valid) throw new Error(validation.errors.join(" "));

  const selectedEpic = selectedEpicForIntake(intake, workspace);
  const target = intake.target;
  const targetSummary =
    target.mode === "existing"
      ? `Existing epic ${selectedEpic?.id ?? target.epicId}-${selectedEpic?.slug ?? "unknown"}\nEpic path: ${selectedEpic?.path ?? "unknown"}`
      : `New epic intent\nProposed epic name: ${compact(target.proposedEpicName)}\nImportant: the GUI does not directly create new epics. Gather the new-epic contract, then stop with a clear handoff unless a canonical new-epic workflow is explicitly available and confirmed.`;

  const epicCatalog = workspace.epics.map(formatEpic).join("\n");
  const selectedTaskCatalog = selectedEpic
    ? formatTaskSummary(selectedEpic)
    : "New epic selected; compare against all current epic summaries before proposing creation.";

  return `You are a RepoHub guided task-creation clarification session launched by the GUI. Follow CLAUDE.md and the canonical RepoHub task workflow. Your job is to minimize assumptions, ask the operator questions, and create a canonical task ticket only after the complete task contract is explicit and confirmed.

Launch metadata:
- Started: ${now.toISOString()}
- Workspace root: ${workspace.root}
- Target: ${targetSummary}

Operator's rough idea:
${intake.idea.trim()}

Visible workspace epic catalog:
${epicCatalog || "- No epics found in the workspace summary."}

Selected epic task catalog for duplicate/overlap screening:
${selectedTaskCatalog}

Required prereads before drafting any ticket:
1. Read CLAUDE.md.
2. Read .claude/commands/rh-task.md and .claude/commands/rh-task-new.md.
3. For an existing target epic, read the selected epic epic.md and INDEX.md.
4. Search/read relevant repo docs/code/task artifacts implied by the idea before proposing scope.
5. Check the selected epic's current tasks for duplicate or overlapping work.

Ready-to-create contract — do not create the task until every item is gathered or explicitly marked unavailable and confirmed:
${REQUIRED_CONTRACT.map((item) => `- ${item}`).join("\n")}

Clarification behavior:
- Ask follow-up questions whenever any material detail is missing or ambiguous.
- Prefer the pi.dev questionnaire add-on only when it is available in the current Pi session.
- In RepoHub GUI Pi RPC, extension UI custom() is not available per the RPC protocol; if the questionnaire tool/add-on cannot run, fall back to normal RPC-supported input/select/confirm questions one at a time.
- Keep questions concrete and avoid assuming implementation details before reading relevant context.

Ticket creation behavior:
- Present a final draft summary: title/slug, target epic, goal, scope, non-goals, acceptance criteria, files/repos/docs analyzed, duplicate check result, constraints, risks, and remaining assumptions.
- Ask for explicit operator confirmation before creating files.
- For an existing epic, use the canonical /rh-task new workflow and produce a 🟡 Not started task with v1/checklist.md, v1/plan.md, and v1/trace.md that pass checklist verification and generated progress sync.
- For a new epic, gather epic name/goal/why/scope and task contract, then either use an explicitly available canonical epic-creation workflow or stop with a clear blocked handoff. Do not silently invent an epic folder.
- After creation, report the new task id/path and any verification output. If creation fails or is blocked, report the exact failure/blocker and next action.`;
}

export function createGuidedTaskSessionId(now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `guided-create-task-${stamp}`;
}
