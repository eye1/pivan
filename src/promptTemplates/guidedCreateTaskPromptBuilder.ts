import { renderWorkspacePromptTemplate } from "../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";
import type { EpicSummary, WorkspaceSummary } from "../types";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import {
  GUIDED_CREATE_TASK_ARTIFACT_OWNERSHIP,
  GUIDED_CREATE_TASK_DEVIATION_CONTRACT,
  GUIDED_CREATE_TASK_EXECUTION_FIRST_ANALYSIS,
  GUIDED_CREATE_TASK_OPERATOR_OVERRIDE_PROTOCOL,
  GUIDED_CREATE_TASK_REQUIRED_CONTRACT,
  GUIDED_CREATE_TASK_TECHNICAL_SPEC_CONTRACT,
  guidedCreateTaskCategoryGuidance,
  renderGuidedCreateTaskPrompt,
} from "./guidedCreateTaskPrompt";

function compact(value: string): string {
  return value.replace(/\s+/g, " ").trim();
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

const GUIDED_CREATE_TEMPLATE_KEYS = [
  "startedIso",
  "templateSummary",
  "frictionLookbackLine",
  "targetSummary",
  "workspaceContext",
  "idea",
  "categoryGuidanceBlock",
  "operatorOverrideProtocolBlock",
  "executionFirstAnalysisBlock",
  "readyToCreateContractBlock",
  "artifactOwnershipBlock",
  "technicalSpecContractBlock",
  "deviationContractBlock",
] as const;

export async function buildWorkspaceGuidedCreateTaskPrompt({
  intake,
  workspace,
  now = new Date(),
}: {
  intake: GuidedCreateTaskIntake;
  workspace: WorkspaceSummary;
  now?: Date;
}): Promise<string> {
  const values = buildGuidedCreateTaskPromptValues({ intake, workspace, now });
  const template = await readWorkspacePromptTemplate("guided-create-task");
  return renderWorkspacePromptTemplate(
    template,
    GUIDED_CREATE_TEMPLATE_KEYS,
    GUIDED_CREATE_TEMPLATE_KEYS,
    values,
  );
}

function buildGuidedCreateTaskPromptValues({
  intake,
  workspace,
  now = new Date(),
}: {
  intake: GuidedCreateTaskIntake;
  workspace: WorkspaceSummary;
  now?: Date;
}) {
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
  const categoryGuidance = guidedCreateTaskCategoryGuidance({
    category: intake.category,
    frictionLookbackSessions: intake.frictionLookbackSessions,
  });
  return {
    startedIso: now.toISOString(),
    templateSummary,
    frictionLookbackLine,
    targetSummary,
    workspaceContext,
    idea: intake.idea.trim(),
    categoryGuidanceBlock: categoryGuidance ? `${categoryGuidance}\n\n` : "",
    operatorOverrideProtocolBlock: `Operator override protocol — scoped to Pivan-authored guidance:\n${GUIDED_CREATE_TASK_OPERATOR_OVERRIDE_PROTOCOL.map((item) => `- ${item}`).join("\n")}`,
    executionFirstAnalysisBlock: `Execution-first task formation — analysis happens before the ticket unless an exception applies:\n${GUIDED_CREATE_TASK_EXECUTION_FIRST_ANALYSIS.map((item) => `- ${item}`).join("\n")}`,
    readyToCreateContractBlock: `Ready-to-create contract — for an existing target epic, do not create the task until every item is gathered, resolved, or explicitly marked unavailable with no material assumption being encoded:\n${GUIDED_CREATE_TASK_REQUIRED_CONTRACT.map((item) => `- ${item}`).join("\n")}`,
    artifactOwnershipBlock: `Task artifact ownership — avoid duplicating the task contract across files:\n${GUIDED_CREATE_TASK_ARTIFACT_OWNERSHIP.map((item) => `- ${item}`).join("\n")}`,
    technicalSpecContractBlock: `Technical-spec execution packet — make proven implementation details explicit without inventing unknowns:\n${GUIDED_CREATE_TASK_TECHNICAL_SPEC_CONTRACT.map((item) => `- ${item}`).join("\n")}`,
    deviationContractBlock: `Bounded coder deviation authority — permit evidence-based local improvement without scope drift:\n${GUIDED_CREATE_TASK_DEVIATION_CONTRACT.map((item) => `- ${item}`).join("\n")}`,
  };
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
