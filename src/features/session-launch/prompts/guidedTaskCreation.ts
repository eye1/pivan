import { isEpicTaskTemplateId, type EpicTaskTemplate } from "../domain/epicTaskTemplates";
import {
  GUIDED_CREATE_TASK_FRICTION_CATEGORY,
  GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY,
  isGuidedCreateTaskCategoryId,
  type GuidedCreateTaskCategoryId,
  type GuidedCreateTaskInput,
  type GuidedCreateTaskTemplateId,
} from "../model/guidedCreateTaskIntake";
import frictionScanGuidance from "./categories/friction-scan.md?raw";
import epicRetrospectiveGuidance from "./categories/epic-retrospective.md?raw";
import dependencyAuditGuidance from "./categories/dependency-audit.md?raw";
import guardrailsGuidance from "./categories/improve-architectural-guardrails.md?raw";
import refactoringGuidance from "./categories/improve-code-abstraction-refactoring.md?raw";
import documentationGuidance from "./categories/improve-documentation.md?raw";
import optimizeCiGuidance from "./categories/optimize-ci.md?raw";
import removeDormantCodeGuidance from "./categories/remove-dormant-code.md?raw";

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
    id: GUIDED_CREATE_TASK_FRICTION_CATEGORY,
    label: "Friction scan",
    description: "Find task ideas from recent AI-session friction.",
    requiresFrictionLookback: true,
    guidance: ({ frictionLookbackSessions }) =>
      fillLookback(frictionScanGuidance, frictionLookbackSessions),
  },
  {
    id: GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY,
    label: "Epic retrospective",
    description: "Review what worked and what to change in this epic.",
    guidance: () => epicRetrospectiveGuidance.trimEnd(),
  },
  {
    id: "improve-code-abstraction-refactoring",
    label: "Improve code abstraction/refactoring",
    description: "Find bounded behavior-preserving refactor candidates.",
    guidance: () => fillLookback(refactoringGuidance),
  },
  {
    id: "improve-documentation",
    label: "Improve documentation",
    description: "Shrink documentation within size limits so sessions read less.",
    guidance: () => fillLookback(documentationGuidance),
  },
  {
    id: "improve-architectural-guardrails",
    label: "Improve architectural guardrails",
    description: "Turn rules that live only in prose into checks that fail the build.",
    guidance: () => fillLookback(guardrailsGuidance),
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
  {
    id: "dependency-audit",
    label: "Dependency audit",
    description: "Audit dependencies and agree small, safe upgrade tasks.",
    guidance: () => fillLookback(dependencyAuditGuidance),
  },
] as const satisfies readonly GuidedCreateTaskCategorySpec[];

export type GuidedCreateTaskIntake = GuidedCreateTaskInput & {
  autostartImplementation?: boolean;
};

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
