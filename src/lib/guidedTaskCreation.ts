import type { EpicSummary, WorkspaceSummary } from "../types";

type GuidedCreateTaskTarget =
  | { mode: "existing"; epicId: string }
  | { mode: "new"; proposedEpicName: string };

export const GUIDED_CREATE_TASK_CATEGORIES = [
  {
    id: "friction-scan",
    label: "friction scan",
    description: "Find task ideas from recent Pi-session friction.",
  },
  {
    id: "increase-test-coverage",
    label: "increase test coverage",
    description: "Identify high-ROI additive tests from coverage gaps.",
  },
  {
    id: "improve-code-abstraction-refactoring",
    label: "improve code abstraction/refactoring",
    description: "Find bounded behavior-preserving refactor candidates.",
  },
  {
    id: "improve-documentation",
    label: "improve documentation",
    description: "Find compact docs improvements and recent-change drift.",
  },
] as const;

type GuidedCreateTaskCategoryId = (typeof GUIDED_CREATE_TASK_CATEGORIES)[number]["id"];
export type GuidedCreateTaskTemplateId = "general" | GuidedCreateTaskCategoryId;

export const GUIDED_CREATE_TASK_FRICTION_LOOKBACKS = [5, 10, 20] as const;

export type GuidedCreateTaskIntake = {
  idea: string;
  category: GuidedCreateTaskTemplateId;
  frictionLookbackSessions?: number;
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

export function validateGuidedCreateTaskIntake(
  intake: GuidedCreateTaskIntake,
  workspace: WorkspaceSummary | null,
): GuidedCreateTaskValidation {
  const errors: string[] = [];
  if (!compact(intake.idea)) errors.push("Describe the task idea before starting clarification.");

  if (
    intake.category !== "general" &&
    !GUIDED_CREATE_TASK_CATEGORIES.some((category) => category.id === intake.category)
  ) {
    errors.push("Select a task type before starting clarification.");
  }
  if (
    intake.category === "friction-scan" &&
    !GUIDED_CREATE_TASK_FRICTION_LOOKBACKS.some(
      (lookback) => lookback === intake.frictionLookbackSessions,
    )
  ) {
    errors.push("Choose a bounded recent-session lookback for the friction scan.");
  }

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

function totalTaskCount(workspace: WorkspaceSummary): number {
  return workspace.epics.reduce((sum, epic) => sum + epic.tasks.length, 0);
}

function existingEpicTargetSummary(epic: EpicSummary | null, epicId: string): string {
  if (!epic) {
    return `Existing epic ${epicId}-unknown\nEpic path: unknown\nCurrent task count: unknown`;
  }
  return [
    `Existing epic ${epic.id}-${epic.slug}`,
    `Epic path: ${epic.path}`,
    `Epic status: ${epic.statusText ?? "unknown"}`,
    `Current task count: ${epic.tasks.length}`,
    `Duplicate/overlap lookup: run a bounded grep/scan of ${epic.path}/INDEX.md for task id/slug/title matches against the candidate (e.g. grep -nEi 'TNNN|<slug-fragment>|<title-keyword>' ${epic.path}/INDEX.md); do not read the full index into context.`,
  ].join("\n");
}

function categoryForIntake(intake: GuidedCreateTaskIntake) {
  return GUIDED_CREATE_TASK_CATEGORIES.find((category) => category.id === intake.category);
}

export function guidedCreateTaskCategoryLabel(intake: GuidedCreateTaskIntake): string {
  if (intake.category === "general") return "general task";
  return categoryForIntake(intake)?.label ?? "uncategorized";
}

function categoryGuidance(intake: GuidedCreateTaskIntake): string {
  switch (intake.category) {
    case "general":
      return "";
    case "friction-scan":
      return [
        `Category-specific analysis: friction scan`,
        `- Inspect at most ${intake.frictionLookbackSessions} recent Pi sessions across this workspace; keep the scan bounded and summarize the evidence used.`,
        "- Look for operator corrections, failed tool calls, command retries, wrong initial approaches, and research-heavy/codebase-scanning friction that indicates reusable work.",
        "- Classify findings by routing layer before drafting: task-scope items stay in the affected task, epic-scope work may become a task in the selected epic, and harness/process findings must follow the E0006 proposed-stub rules from CLAUDE.md/rh-checkpoint rather than being forced into the selected epic.",
        "- Prefer one clearly scoped candidate task over a grab bag; explain any discarded findings briefly in the final draft.",
      ].join("\n");
    case "increase-test-coverage":
      return [
        "Category-specific analysis: increase test coverage",
        "- Inspect relevant coverage reports, existing test layout, and nearby source seams before proposing scope.",
        "- Favor high-ROI additive tests that document current behavior and reduce regression risk; do not propose broad rewrites just to raise percentages.",
        "- Identify the exact validation command(s), fixture needs, and files likely to change before drafting the ticket.",
      ].join("\n");
    case "improve-code-abstraction-refactoring":
      return [
        "Category-specific analysis: improve code abstraction/refactoring",
        "- Inspect code hotspots, ownership boundaries, and architecture docs before proposing scope.",
        "- Keep the candidate bounded and behavior-preserving, with validation seams and rollback risk called out explicitly.",
        "- Avoid vague cleanup tickets; draft around a specific abstraction boundary or repeated pattern with observable maintainability benefit.",
      ].join("\n");
    case "improve-documentation":
      return [
        "Category-specific analysis: improve documentation",
        "- Derive the documentation corpus from the selected epic and its repo context: read the selected epic's epic.md and repos.md when present, and use a bounded grep/scan of the epic INDEX.md for relevant task/doc references instead of loading the full task index into context; then inspect only relevant repo-local docs such as README.md, docs/*, and release-note docs when they match the idea.",
        "- Check whether recent code, product, or workflow changes in the selected repo context are reflected accurately in those docs before proposing scope; call out the exact drift or opportunity found.",
        "- Optimize for compact agent-facing documentation: a brief useful codebase summary plus high-value read-on-demand routing that avoids expensive whole-codebase parsing without adding excessive mandatory context.",
        "- Check duplicate or overlapping documentation tasks before drafting, and keep the candidate to one small, high-value docs improvement unless the operator explicitly asks for a broader audit.",
      ].join("\n");
    default:
      return "Category-specific analysis: unavailable — stop and ask the operator to select a quick task category.";
  }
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
  const category = categoryForIntake(intake);
  const templateSummary =
    intake.category === "general"
      ? "none (general task)"
      : (category?.label ?? "unknown quick template");
  const frictionLookbackLine =
    intake.category === "friction-scan"
      ? `\n- Friction lookback: ${intake.frictionLookbackSessions} recent Pi sessions maximum`
      : "";
  const targetSummary =
    target.mode === "existing"
      ? existingEpicTargetSummary(selectedEpic, target.epicId)
      : `New epic intent\nProposed epic name: ${compact(target.proposedEpicName)}\nImportant: the GUI does not directly create new epics. Gather the new-epic contract, then stop with a clear handoff unless a canonical new-epic workflow is explicitly available and confirmed.`;

  const workspaceContext = [
    `Workspace root: ${workspace.root}`,
    `Epic count: ${workspace.epics.length}`,
    `Task count across workspace summary: ${totalTaskCount(workspace)}`,
    `Primary epic index: ${workspace.root}/epics/<E000N-slug>/INDEX.md`,
  ].join("\n");

  return `You are a RepoHub guided task-creation clarification session launched by the GUI. Follow CLAUDE.md and the canonical RepoHub task workflow. Your job is to minimize assumptions, ask the operator questions, and create a canonical task ticket only after the complete task contract is explicit and confirmed.

Launch metadata:
- Started: ${now.toISOString()}
- Task template: ${templateSummary}${frictionLookbackLine}
- Target: ${targetSummary}

Compact workspace context (intentionally not a full epic/task listing):
${workspaceContext}

Operator's rough idea:
${intake.idea.trim()}

${categoryGuidance(intake) ? `${categoryGuidance(intake)}\n\n` : ""}Required prereads before drafting any ticket:
1. Read CLAUDE.md.
2. Read .claude/commands/rh-task.md and .claude/commands/rh-task-new.md.
3. For an existing target epic, read the selected epic epic.md (required). Do not read the full epic INDEX.md into context; the compact epic metadata above plus a bounded duplicate/overlap lookup is sufficient. Do not rely on this prompt as the full task catalog.
4. Search/read relevant repo docs/code/task artifacts implied by the idea before proposing scope.
5. Check the selected epic's current tasks for duplicate or overlapping work using a bounded lookup: grep/scan the epic INDEX.md for task id/slug/title matches against the candidate (e.g. grep -nEi 'TNNN|<slug-fragment>|<title-keyword>' <epic-path>/INDEX.md) and read only the few candidate matching checklists, not the whole catalog.
6. If a new epic is requested, inspect README.md and run bounded grep/scans of existing epic INDEX.md files only as needed for overlap; avoid dumping all current tasks into the conversation.

Ready-to-create contract — do not create the task until every item is gathered or explicitly marked unavailable and confirmed:
${REQUIRED_CONTRACT.map((item) => `- ${item}`).join("\n")}

Clarification behavior:
- Ask follow-up questions whenever any material detail is missing or ambiguous.
- Do not call the native pi.dev questionnaire tool in this RPC session; that tool can return an immediate RPC UI error even though RepoHub can render questionnaires itself.
- For grouped clarifying questions, send a normal assistant message containing only a RepoHub questionnaire protocol block with a brief requirement-summary title, then stop and wait for the operator's answer message.
- Protocol block shape:
~~~json
{"type":"repohub-questionnaire","title":"Clarify task scope for <brief user requirement>","questions":[{"id":"scope","label":"Scope","prompt":"What should this task cover?","options":[{"value":"minimal","label":"Minimal implementation"}],"allowOther":true}]}
~~~
- After emitting a protocol block, wait for a "Questionnaire answers:" user message before continuing; do not duplicate those same questions inline unless the operator asks for a different path.
- Use RPC-supported input/select/confirm or plain questions for single simple clarifications.
- Keep questions concrete and avoid assuming implementation details before reading relevant context.

Final ticket confirmation protocol:
- After presenting the final draft summary, do not ask the operator to type confirmation in the CLI.
- Send a normal assistant message containing only this confirmation-style RepoHub questionnaire protocol block, then stop and wait for the operator's answer message:
~~~json
{"type":"repohub-questionnaire","style":"confirmation","title":"Confirm task ticket creation","confirmLabel":"Confirm","confirmMessage":"Confirmation: create the task ticket as drafted.","commentLabel":"Comment / request changes","commentPlaceholder":"Type requested edits instead of confirming…","questions":[{"id":"final_confirmation","label":"Create task?","prompt":"Create the task ticket as drafted?","options":[{"value":"confirm","label":"Confirm","description":"Create the task ticket as drafted."}],"allowOther":true}]}
~~~
- Treat the exact message "Confirmation: create the task ticket as drafted." as explicit operator confirmation to create the files.
- Treat any other typed response/comment as a change request or clarification; revise the draft and repeat the final confirmation protocol before creating files.

Ticket creation behavior:
- Present a final draft summary: title/slug, target epic, goal, scope, non-goals, acceptance criteria, files/repos/docs analyzed, duplicate check result, constraints, risks, and remaining assumptions.
- Ask for explicit operator confirmation through the final confirmation protocol before creating files.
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
