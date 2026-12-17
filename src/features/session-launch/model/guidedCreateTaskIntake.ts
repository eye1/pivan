import { validCreatorSlug } from "../../../lib/piSessionName";
import type { WorkspaceSummary } from "../../../types";
import { isEpicTaskTemplateId, type EpicTaskTemplate } from "../domain/epicTaskTemplates";

type GuidedCreateTaskTarget =
  { mode: "existing"; epicId: string } | { mode: "new"; proposedEpicName?: string };

export const GUIDED_CREATE_TASK_FRICTION_CATEGORY = "friction-scan";
export const GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY = "epic-retrospective";
export const GUIDED_CREATE_TASK_FRICTION_LOOKBACKS = [5, 10, 20] as const;
export const GUIDED_TASK_IMAGE_LIMIT = 8;
export const GUIDED_TASK_IMAGE_BYTE_LIMIT = 50 * 1024 * 1024;

const GUIDED_CREATE_TASK_CATEGORY_IDS = [
  GUIDED_CREATE_TASK_FRICTION_CATEGORY,
  GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY,
  "improve-code-abstraction-refactoring",
  "improve-documentation",
  "improve-architectural-guardrails",
  "optimize-ci",
  "remove-dormant-code",
  "dependency-audit",
] as const;

export type GuidedCreateTaskCategoryId = (typeof GUIDED_CREATE_TASK_CATEGORY_IDS)[number];
export type GuidedCreateTaskTemplateId =
  "general" | GuidedCreateTaskCategoryId | EpicTaskTemplate["id"];

type GuidedTaskImage = {
  id: string;
  name: string | null;
  mimeType: string;
  byteSize: number;
  tempPath: string;
};

export type GuidedCreateTaskInput = {
  images?: readonly GuidedTaskImage[];
  idea: string;
  proposedSlug?: string;
  category: GuidedCreateTaskTemplateId;
  epicTemplate?: EpicTaskTemplate;
  frictionLookbackSessions?: number;
  target: GuidedCreateTaskTarget;
};

type GuidedCreateTaskValidation = {
  valid: boolean;
  errors: string[];
};

export function isGuidedTaskImageMimeType(mimeType: string): boolean {
  return ["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mimeType.toLowerCase());
}

export function isGuidedCreateTaskCategoryId(
  category: string,
): category is GuidedCreateTaskCategoryId {
  return GUIDED_CREATE_TASK_CATEGORY_IDS.some((categoryId) => categoryId === category);
}

export function roughIdeaOptional(
  { category, target, epicTemplate }: GuidedCreateTaskInput,
  workspace: WorkspaceSummary | null,
): boolean {
  if (target.mode !== "existing") return false;
  if (isGuidedCreateTaskCategoryId(category)) return true;
  return (
    isEpicTaskTemplateId(category) &&
    epicTemplate?.id === category &&
    epicTemplate.workspaceRoot === workspace?.root &&
    epicTemplate.epicId === target.epicId &&
    epicTemplate.id.startsWith(`epic:${epicTemplate.epicId}:`) &&
    Boolean(
      epicTemplate.name.trim() && epicTemplate.description.trim() && epicTemplate.guidance.trim(),
    )
  );
}

export function validateGuidedCreateTaskIntake(
  intake: GuidedCreateTaskInput,
  workspace: WorkspaceSummary | null,
): GuidedCreateTaskValidation {
  const errors: string[] = [];
  if (intake.proposedSlug !== undefined && !validCreatorSlug(intake.proposedSlug))
    errors.push(
      "slug must be 1–64 lowercase letters or digits separated by optional single hyphens",
    );
  const ideaOptional = roughIdeaOptional(intake, workspace);
  if (
    intake.category === GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY &&
    intake.target.mode === "new"
  ) {
    errors.push("Choose an existing epic to review.");
  } else if (!intake.idea.trim() && !intake.images?.length && !ideaOptional) {
    errors.push("Describe the task idea before starting clarification.");
  }
  if (
    intake.images &&
    (intake.images.length > GUIDED_TASK_IMAGE_LIMIT ||
      intake.images.some(
        (image) =>
          !image.id ||
          !image.tempPath ||
          !isGuidedTaskImageMimeType(image.mimeType) ||
          image.byteSize <= 0 ||
          image.byteSize > GUIDED_TASK_IMAGE_BYTE_LIMIT ||
          !Number.isInteger(image.byteSize),
      ))
  )
    errors.push("Remove invalid screenshots before starting clarification.");

  const { category, target } = intake;
  if (isEpicTaskTemplateId(category)) {
    if (!ideaOptional) {
      errors.push(
        "Selected epic template is unavailable for this target. Choose a valid task type.",
      );
    }
  } else if (category !== "general" && !isGuidedCreateTaskCategoryId(category)) {
    errors.push("Select a task type before starting clarification.");
  } else if (intake.epicTemplate) {
    errors.push("Epic template does not match the selected task type.");
  }
  if (
    category === GUIDED_CREATE_TASK_FRICTION_CATEGORY &&
    !GUIDED_CREATE_TASK_FRICTION_LOOKBACKS.some(
      (lookback) => lookback === intake.frictionLookbackSessions,
    )
  ) {
    errors.push("Choose a bounded recent-session lookback for the friction scan.");
  }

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
