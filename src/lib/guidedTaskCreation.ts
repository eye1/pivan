import type { EpicSummary, WorkspaceSummary } from "../types";
import {
  guidedCreateTaskCategoryGuidance,
  renderGuidedCreateTaskPrompt,
} from "../promptTemplates/guidedCreateTaskPrompt";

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

  return renderGuidedCreateTaskPrompt({
    startedIso: now.toISOString(),
    templateSummary,
    frictionLookbackLine,
    targetSummary,
    workspaceContext,
    idea: intake.idea,
    categoryGuidance: guidedCreateTaskCategoryGuidance({
      category: intake.category,
      frictionLookbackSessions: intake.frictionLookbackSessions,
    }),
  });
}

export function createGuidedTaskSessionId(now = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z")
    .replace("T", "-");
  return `guided-create-task-${stamp}`;
}
