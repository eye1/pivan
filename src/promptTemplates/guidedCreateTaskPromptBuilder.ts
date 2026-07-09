import type { EpicSummary, WorkspaceSummary } from "../types";
import {
  GUIDED_CREATE_TASK_CATEGORIES,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
} from "../lib/guidedTaskCreation";
import {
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
