import type { WorkspaceSummary } from "../types";
import {
  isEpicTaskTemplateId,
  type EpicTaskTemplate,
} from "../features/session-launch/domain/epicTaskTemplates";
import frictionScanGuidance from "../features/session-launch/prompts/categories/friction-scan.md?raw";
import testCoverageGuidance from "../features/session-launch/prompts/categories/increase-test-coverage.md?raw";
import refactoringGuidance from "../features/session-launch/prompts/categories/improve-code-abstraction-refactoring.md?raw";
import documentationGuidance from "../features/session-launch/prompts/categories/improve-documentation.md?raw";
import optimizeCiGuidance from "../features/session-launch/prompts/categories/optimize-ci.md?raw";
import removeDormantCodeGuidance from "../features/session-launch/prompts/categories/remove-dormant-code.md?raw";

type GuidedCreateTaskTarget =
  { mode: "existing"; epicId: string } | { mode: "new"; proposedEpicName?: string };

const GUIDED_CREATE_TASK_CATEGORY_IDS = [
  "friction-scan",
  "increase-test-coverage",
  "improve-code-abstraction-refactoring",
  "improve-documentation",
  "optimize-ci",
  "remove-dormant-code",
] as const;

type GuidedCreateTaskCategoryId = (typeof GUIDED_CREATE_TASK_CATEGORY_IDS)[number];
export type GuidedCreateTaskTemplateId =
  "general" | GuidedCreateTaskCategoryId | EpicTaskTemplate["id"];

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

const fillLookback = (text: string, sessions?: number) =>
  text
    .split("{{frictionLookbackSessions}}")
    .join(String(sessions ?? ""))
    .trimEnd();

export const GUIDED_CREATE_TASK_CATEGORIES = [
  {
    id: "friction-scan",
    label: "friction scan",
    description: "Find task ideas from recent AI-session friction.",
    requiresFrictionLookback: true,
    guidance: ({ frictionLookbackSessions }) =>
      fillLookback(frictionScanGuidance, frictionLookbackSessions),
  },
  {
    id: "increase-test-coverage",
    label: "increase test coverage",
    description: "Identify high-ROI additive tests from coverage gaps.",
    guidance: () => fillLookback(testCoverageGuidance),
  },
  {
    id: "improve-code-abstraction-refactoring",
    label: "improve code abstraction/refactoring",
    description: "Find bounded behavior-preserving refactor candidates.",
    guidance: () => fillLookback(refactoringGuidance),
  },
  {
    id: "improve-documentation",
    label: "improve documentation",
    description: "Find compact docs improvements and recent-change drift.",
    guidance: () => fillLookback(documentationGuidance),
  },
  {
    id: "optimize-ci",
    label: "Optimize CI",
    description: "Choose one evidence-led CI investment for fast, reliable feedback.",
    guidance: () => fillLookback(optimizeCiGuidance),
  },
  {
    id: "remove-dormant-code",
    label: "Remove dormant code",
    description: "Find unused code, tools and CI jobs worth deleting.",
    guidance: () => fillLookback(removeDormantCodeGuidance),
  },
] as const satisfies readonly GuidedCreateTaskCategorySpec[];

export const GUIDED_CREATE_TASK_FRICTION_LOOKBACKS = [5, 10, 20] as const;

type GuidedTaskImage = {
  id: string;
  name: string | null;
  mimeType: string;
  byteSize: number;
  tempPath: string;
};

export type GuidedCreateTaskIntake = {
  images?: readonly GuidedTaskImage[];
  autostartImplementation?: boolean;
  idea: string;
  category: GuidedCreateTaskTemplateId;
  epicTemplate?: EpicTaskTemplate;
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
  epicTemplate,
}: {
  category: GuidedCreateTaskTemplateId;
  frictionLookbackSessions?: number;
  epicTemplate?: EpicTaskTemplate;
}): string {
  if (category === "general") return "";
  if (isEpicTaskTemplateId(category) && epicTemplate?.id === category) {
    return [
      `Epic-local guidance preset: ${epicTemplate.name} (${epicTemplate.id})`,
      `Source: ${epicTemplate.relativePath}`,
      "This is additive task-formation guidance, not execution consent or permission to override common workflow, release/deploy or safety gates.",
      epicTemplate.guidance,
    ].join("\n");
  }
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
  if (!compact(intake.idea) && !intake.images?.length && !isEpicTaskTemplateId(intake.category))
    errors.push("Describe the task idea before starting clarification.");
  if (
    intake.images &&
    (intake.images.length > 8 ||
      intake.images.some(
        (image) =>
          !image.id ||
          !image.tempPath ||
          !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(
            image.mimeType.toLowerCase(),
          ) ||
          image.byteSize <= 0 ||
          image.byteSize > 50 * 1024 * 1024 ||
          !Number.isInteger(image.byteSize),
      ))
  )
    errors.push("Remove invalid screenshots before starting clarification.");

  const category = guidedCreateTaskCategorySpec(intake.category);
  if (isEpicTaskTemplateId(intake.category)) {
    const template = intake.epicTemplate;
    if (
      !template ||
      template.id !== intake.category ||
      template.workspaceRoot !== workspace?.root ||
      intake.target.mode !== "existing" ||
      template.epicId !== intake.target.epicId ||
      !template.id.startsWith(`epic:${template.epicId}:`) ||
      !template.name.trim() ||
      !template.description.trim() ||
      !template.guidance.trim()
    ) {
      errors.push(
        "Selected epic template is unavailable for this target. Choose a valid task type.",
      );
    }
  } else if (intake.category !== "general" && !category) {
    errors.push("Select a task type before starting clarification.");
  } else if (intake.epicTemplate) {
    errors.push("Epic template does not match the selected task type.");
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
  }

  return { valid: errors.length === 0, errors };
}

function categoryForIntake(intake: GuidedCreateTaskIntake) {
  return guidedCreateTaskCategorySpec(intake.category);
}

export function guidedCreateTaskCategoryLabel(intake: GuidedCreateTaskIntake): string {
  if (intake.category === "general") return "general task";
  if (isEpicTaskTemplateId(intake.category) && intake.epicTemplate?.id === intake.category) {
    return intake.epicTemplate.name;
  }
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
