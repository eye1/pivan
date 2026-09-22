import {
  renderWorkspacePromptTemplate,
  type PromptRenderValues,
} from "../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";
import type { EpicSummary, WorkspaceSummary } from "../types";
import {
  guidedCreateTaskCategoryGuidance,
  guidedCreateTaskCategoryLabel,
  guidedCreateTaskCategorySpec,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import {
  GUIDED_CREATE_TASK_ARTIFACT_OWNERSHIP,
  GUIDED_CREATE_TASK_CHAIN_CONTRACT,
  GUIDED_CREATE_TASK_CHAIN_TITLE,
  GUIDED_CREATE_TASK_DEVIATION_CONTRACT,
  GUIDED_CREATE_TASK_EXECUTION_FIRST_ANALYSIS,
  GUIDED_CREATE_TASK_OPERATOR_OVERRIDE_PROTOCOL,
  GUIDED_CREATE_TASK_REQUIRED_CONTRACT,
  GUIDED_CREATE_TASK_TECHNICAL_SPEC_CONTRACT,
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
    `Duplicate/overlap lookup: run a bounded grep/scan of ${epic.path}/INDEX.md for task id/slug/title matches against the candidate (e.g. grep -nEi 'TNNNN|<slug-fragment>|<title-keyword>' ${epic.path}/INDEX.md); do not read the full index into context.`,
  ].join("\n");
}

function newEpicTargetSummary(proposedEpicName?: string): string {
  const compactName = compact(proposedEpicName ?? "");
  const nameLine = compactName
    ? `Proposed epic name: ${compactName}`
    : "Proposed epic name: unavailable — to be clarified during this session";
  return [
    "New epic intent",
    nameLine,
    "Important: the GUI does not directly create new epics. Gather the new-epic contract, then stop with a clear handoff unless a canonical new-epic workflow is explicitly available and confirmed.",
  ].join("\n");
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

type GuidedCreateTaskPromptValueKey = (typeof GUIDED_CREATE_TEMPLATE_KEYS)[number];

type GuidedCreateTaskPromptValues = PromptRenderValues &
  Record<GuidedCreateTaskPromptValueKey, string>;

function renderContractBlock(title: string, lines: readonly string[]) {
  return `${title}:\n${lines.map((item) => `- ${item}`).join("\n")}`;
}

function buildGuidedCreateTaskPromptValues({
  intake,
  workspace,
  now = new Date(),
}: {
  intake: GuidedCreateTaskIntake;
  workspace: WorkspaceSummary;
  now?: Date;
}): GuidedCreateTaskPromptValues {
  const validation = validateGuidedCreateTaskIntake(intake, workspace);
  if (!validation.valid) throw new Error(validation.errors.join(" "));

  const selectedEpic = selectedEpicForIntake(intake, workspace);
  const target = intake.target;
  const category = guidedCreateTaskCategorySpec(intake.category);
  const templateSummary =
    intake.category === "general" ? "none (general task)" : guidedCreateTaskCategoryLabel(intake);
  const frictionLookbackLine = category?.requiresFrictionLookback
    ? `\n- Friction lookback: ${intake.frictionLookbackSessions} recent Pi sessions maximum`
    : "";
  const targetSummary =
    target.mode === "existing"
      ? existingEpicTargetSummary(selectedEpic, target.epicId)
      : newEpicTargetSummary(target.proposedEpicName);

  const workspaceContext = [
    `Workspace root: ${workspace.root}`,
    `Epic count: ${workspace.epics.length}`,
    `Task count across workspace summary: ${totalTaskCount(workspace)}`,
    `Primary epic index: ${workspace.root}/epics/<E000N-slug>/INDEX.md`,
  ].join("\n");
  const categoryGuidance = guidedCreateTaskCategoryGuidance({
    category: intake.category,
    frictionLookbackSessions: intake.frictionLookbackSessions,
    epicTemplate: intake.epicTemplate,
  });
  return {
    startedIso: now.toISOString(),
    templateSummary,
    frictionLookbackLine,
    targetSummary,
    workspaceContext,
    idea: intake.idea.trim(),
    categoryGuidanceBlock: categoryGuidance ? `${categoryGuidance}\n\n` : "",
    operatorOverrideProtocolBlock: renderContractBlock(
      "Operator override protocol — scoped to Pivan-authored guidance",
      GUIDED_CREATE_TASK_OPERATOR_OVERRIDE_PROTOCOL,
    ),
    executionFirstAnalysisBlock: renderContractBlock(
      "Execution-first task formation — analysis happens before the ticket unless an exception applies",
      GUIDED_CREATE_TASK_EXECUTION_FIRST_ANALYSIS,
    ),
    // Keep the established placeholder so maintained/custom templates need no syntax migration.
    readyToCreateContractBlock: [
      renderContractBlock(
        "Ready-to-create contract — for an existing target epic, do not create the task until every item is gathered, resolved, or explicitly marked unavailable with no material assumption being encoded",
        GUIDED_CREATE_TASK_REQUIRED_CONTRACT,
      ),
      renderContractBlock(GUIDED_CREATE_TASK_CHAIN_TITLE, GUIDED_CREATE_TASK_CHAIN_CONTRACT),
    ].join("\n\n"),
    artifactOwnershipBlock: renderContractBlock(
      "Task artifact ownership — avoid duplicating the task contract across files",
      GUIDED_CREATE_TASK_ARTIFACT_OWNERSHIP,
    ),
    technicalSpecContractBlock: renderContractBlock(
      "Technical-spec execution packet — make proven implementation details explicit without inventing unknowns",
      GUIDED_CREATE_TASK_TECHNICAL_SPEC_CONTRACT,
    ),
    deviationContractBlock: renderContractBlock(
      "Bounded coder deviation authority — permit evidence-based local improvement without scope drift",
      GUIDED_CREATE_TASK_DEVIATION_CONTRACT,
    ),
  };
}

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
  return (
    renderWorkspacePromptTemplate(
      template,
      GUIDED_CREATE_TEMPLATE_KEYS,
      GUIDED_CREATE_TEMPLATE_KEYS,
      values,
    ) + autostartHandoffPrompt(intake)
  );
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
  const values = buildGuidedCreateTaskPromptValues({ intake, workspace, now });
  return (
    renderGuidedCreateTaskPrompt({
      startedIso: values.startedIso,
      templateSummary: values.templateSummary,
      frictionLookbackLine: values.frictionLookbackLine,
      targetSummary: values.targetSummary,
      workspaceContext: values.workspaceContext,
      idea: values.idea,
      categoryGuidance: values.categoryGuidanceBlock.trim(),
    }) + autostartHandoffPrompt(intake)
  );
}

function autostartHandoffPrompt(intake: GuidedCreateTaskIntake): string {
  if (!intake.autostartImplementation) return "";
  return `\n\nAutostart implementation — captured operator opt-in for this creation session:
- For EACH eligible ticket published by this session, finish all creator-owned writes, applicable tech spec, explicit finalized creation state, checklist verification, plan/checklist lint, navigation checks, progress sync and final creation sweep BEFORE handoff.
- Then call: pivan-harness task-start "<absolute-created-task-path>". This separate verified helper/native handoff is not stub publication. Never republish a ticket to request launch.
- For a requested executable chain, finish declaration and verification of ALL members under the common chain contract before handing off only the initial task; do not independently start downstream members. This opted-in initial start approves the unchanged declared snapshot once; successors wait for authoritative finalization and settlement, with no manual registration steps.
- The app uses normal Kanban Start in a separate background session with saved HITL gates and app-default model/thinking. Do not implement in this clarification session or weaken task/epic gates.
- Once requested, stop writing that ticket, including later sweeps: an implementation worker may already own it. Complete any other tickets independently, then summarize without rewriting handed-off task state.
- Report the helper's actual per-ticket disposition. Submitted/claimed/unknown is NOT started; never blindly retry an uncertain launch. Preserve created tickets on skipped/rejected/failed/unavailable outcomes and point to normal Kanban Start or Resume after inspecting recorded scheduler/session evidence.
- Proposed, blocked, incomplete, cancelled, terminal, already-running or foreign tickets must not auto-start. An unavailable helper/app capability requires a coordinated upgrade or manual Kanban recovery, not an alternative control API.\n`;
}
