import type { WorkspaceSummary } from "../types";

type GuidedCreateTaskTarget =
  | { mode: "existing"; epicId: string }
  | { mode: "new"; proposedEpicName: string };

const GUIDED_CREATE_TASK_CATEGORY_IDS = [
  "friction-scan",
  "increase-test-coverage",
  "improve-code-abstraction-refactoring",
  "improve-documentation",
] as const;

type GuidedCreateTaskCategoryId = (typeof GUIDED_CREATE_TASK_CATEGORY_IDS)[number];
export type GuidedCreateTaskTemplateId = "general" | GuidedCreateTaskCategoryId;

type GuidedCreateTaskCategoryGuidanceInput = {
  frictionLookbackSessions?: number;
};

export type GuidedCreateTaskCategorySpec = {
  readonly id: GuidedCreateTaskCategoryId;
  readonly label: string;
  readonly description: string;
  readonly requiresFrictionLookback?: boolean;
  readonly guidance: (input: GuidedCreateTaskCategoryGuidanceInput) => string;
};

export const GUIDED_CREATE_TASK_CATEGORIES = [
  {
    id: "friction-scan",
    label: "friction scan",
    description: "Find task ideas from recent Pi-session friction.",
    requiresFrictionLookback: true,
    guidance: ({ frictionLookbackSessions }) =>
      [
        `Category-specific analysis: friction scan`,
        `- Inspect at most ${frictionLookbackSessions} recent Pi sessions across this workspace plus related task-local friction artifacts such as \`epics/*/T*/friction.md\`; keep the scan bounded and summarize the evidence used.`,
        "- Use `.agents/skills/rh-task/task-state.md` Step 0 / `What counts as friction` as the canonical friction definition and routing source; do not substitute a local prompt taxonomy.",
        "- Before choosing a ticket, summarize the actual scan as a concise ranked findings/recommendations list with the evidence, likely time/cost waste, and proposed improvement for each high-value finding.",
        "- Classify findings by routing layer before drafting: task-scope items stay in the affected task, epic-scope work may become a task in the selected epic, and harness/process findings must follow the E0001 proposal guidance from AGENTS.md, .agents/skills/rh-task/task-state.md, and .agents/skills/rh-task/e0001-proposals.md rather than being forced into the selected epic.",
        "- Create the highest-value actionable candidate that addresses a scan finding. Do not default to scanner/tooling improvements; choose one only when the scan evidence shows the scanner/tooling gap is the primary blocker.",
        "- Prefer one clearly scoped candidate task over a grab bag; explain any discarded ranked findings briefly in the final post-creation summary.",
      ].join("\n"),
  },
  {
    id: "increase-test-coverage",
    label: "increase test coverage",
    description: "Identify high-ROI additive tests from coverage gaps.",
    guidance: () =>
      [
        "Category-specific analysis: increase test coverage",
        "- Inspect relevant coverage reports, existing test layout, and nearby source seams before proposing scope.",
        "- Favor high-ROI additive tests that document current behavior and reduce regression risk; do not propose broad rewrites just to raise percentages.",
        "- Identify the exact validation command(s), fixture needs, and files likely to change before drafting the ticket.",
      ].join("\n"),
  },
  {
    id: "improve-code-abstraction-refactoring",
    label: "improve code abstraction/refactoring",
    description: "Find bounded behavior-preserving refactor candidates.",
    guidance: () =>
      [
        "Category-specific analysis: improve code abstraction/refactoring",
        "- Before proposing scope or drafting the ticket, explicitly read `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` with the read tool; this is a refactoring task-type requirement, not a universal existing-epic creation baseline.",
        "- Inspect code hotspots, ownership boundaries, and architecture docs before proposing scope.",
        "- Keep the candidate bounded and behavior-preserving, with validation seams and rollback risk called out explicitly.",
        "- Avoid vague cleanup tickets; draft around a specific abstraction boundary or repeated pattern with observable maintainability benefit.",
        "- For the finalized refactoring task packet, make the later-coder prereads explicit in checklist.md and applicable tech-spec.md: read both `.agents/skills/clean-code/SKILL.md` and `.agents/skills/delivery-engineering/SKILL.md` before implementation/refactoring edits.",
      ].join("\n"),
  },
  {
    id: "improve-documentation",
    label: "improve documentation",
    description: "Find compact docs improvements and recent-change drift.",
    guidance: () =>
      [
        "Category-specific analysis: improve documentation",
        "- Derive the documentation corpus from the selected epic and its repo context: read the selected epic's epic.md and repos.md when present, and use a bounded grep/scan of the epic INDEX.md for relevant task/doc references instead of loading the full task index into context; then inspect only relevant repo-local docs such as README.md, docs/*, and release-note docs when they match the idea.",
        "- Check whether recent code, product, or workflow changes in the selected repo context are reflected accurately in those docs before proposing scope; call out the exact drift or opportunity found.",
        "- Optimize for compact agent-facing documentation: a brief useful codebase summary plus high-value read-on-demand routing that avoids expensive whole-codebase parsing without adding excessive mandatory context.",
        "- Check duplicate or overlapping documentation tasks before drafting, and keep the candidate to one small, high-value docs improvement unless the operator explicitly asks for a broader audit.",
      ].join("\n"),
  },
] as const satisfies readonly GuidedCreateTaskCategorySpec[];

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

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function isGuidedCreateTaskCategoryId(
  category: GuidedCreateTaskTemplateId,
): category is GuidedCreateTaskCategoryId {
  return GUIDED_CREATE_TASK_CATEGORY_IDS.some((categoryId) => categoryId === category);
}

export function guidedCreateTaskCategorySpec(
  category: GuidedCreateTaskTemplateId,
): GuidedCreateTaskCategorySpec | null {
  if (!isGuidedCreateTaskCategoryId(category)) return null;
  return GUIDED_CREATE_TASK_CATEGORIES.find((spec) => spec.id === category) ?? null;
}

export function guidedCreateTaskCategoryGuidance({
  category,
  frictionLookbackSessions,
}: {
  category: GuidedCreateTaskTemplateId;
  frictionLookbackSessions?: number;
}): string {
  if (category === "general") return "";
  return (
    guidedCreateTaskCategorySpec(category)?.guidance({ frictionLookbackSessions }) ??
    "Category-specific analysis: unavailable — stop and ask the operator to select a quick task category."
  );
}

export function validateGuidedCreateTaskIntake(
  intake: GuidedCreateTaskIntake,
  workspace: WorkspaceSummary | null,
): GuidedCreateTaskValidation {
  const errors: string[] = [];
  if (!compact(intake.idea)) errors.push("Describe the task idea before starting clarification.");

  const category = guidedCreateTaskCategorySpec(intake.category);
  if (intake.category !== "general" && !category) {
    errors.push("Select a task type before starting clarification.");
  }
  if (
    category?.requiresFrictionLookback &&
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

function categoryForIntake(intake: GuidedCreateTaskIntake) {
  return guidedCreateTaskCategorySpec(intake.category);
}

export function guidedCreateTaskCategoryLabel(intake: GuidedCreateTaskIntake): string {
  if (intake.category === "general") return "general task";
  return categoryForIntake(intake)?.label ?? "uncategorized";
}

export function createGuidedTaskSessionId(now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `guided-create-task-${stamp}`;
}
