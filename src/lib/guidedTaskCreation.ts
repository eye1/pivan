import type { WorkspaceSummary } from "../types";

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

function categoryForIntake(intake: GuidedCreateTaskIntake) {
  return GUIDED_CREATE_TASK_CATEGORIES.find((category) => category.id === intake.category);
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
