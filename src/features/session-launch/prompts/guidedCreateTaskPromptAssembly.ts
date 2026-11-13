import {
  renderWorkspacePromptTemplate,
  type PromptRenderValues,
} from "../../../lib/workspacePromptRenderer";
import type { WorkspacePromptTemplate } from "../../../services/promptTemplates";
import type { EpicSummary, WorkspaceSummary } from "../../../types";
import {
  guidedCreateTaskCategoryGuidance,
  guidedCreateTaskCategoryLabel,
  guidedCreateTaskCategorySpec,
  validateGuidedCreateTaskIntake,
  type GuidedCreateTaskIntake,
} from "../../../lib/guidedTaskCreation";
import {
  renderGuidedCreateTaskLiteralContext,
  renderGuidedCreateTaskInputContext,
} from "./guidedCreateTaskPrompt";

export type GuidedCreateTaskPromptAssets = {
  task: WorkspacePromptTemplate;
  imageRetention: WorkspacePromptTemplate;
  autostartHandoff: WorkspacePromptTemplate;
};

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
  ].join("\n");
}

function newEpicTargetSummary(proposedEpicName?: string): string {
  const compactName = compact(proposedEpicName ?? "");
  const nameLine = compactName
    ? `Proposed epic name: ${compactName}`
    : "Proposed epic name: unavailable — to be clarified during this session";
  return ["New epic intent", nameLine].join("\n");
}

const GUIDED_CREATE_TEMPLATE_KEYS = [
  "launchContextBlock",
  "workspaceContext",
  "inputContextBlock",
] as const;

type GuidedCreateTaskPromptValueKey = (typeof GUIDED_CREATE_TEMPLATE_KEYS)[number];

type GuidedCreateTaskPromptValues = PromptRenderValues &
  Record<GuidedCreateTaskPromptValueKey, string>;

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
    launchContextBlock: renderGuidedCreateTaskLiteralContext(
      `Started: ${now.toISOString()}\nTask template: ${templateSummary}${frictionLookbackLine}\nTarget: ${targetSummary}`,
    ),
    workspaceContext: renderGuidedCreateTaskLiteralContext(workspaceContext),
    inputContextBlock: renderGuidedCreateTaskInputContext({
      idea: intake.idea,
      categoryGuidance,
      hasEpicTemplate: Boolean(intake.epicTemplate),
    }),
  };
}

export function prepareWorkspaceGuidedCreateTaskPrompt({
  intake,
  workspace,
  now = new Date(),
}: {
  intake: GuidedCreateTaskIntake;
  workspace: WorkspaceSummary;
  now?: Date;
}) {
  const values = buildGuidedCreateTaskPromptValues({ intake, workspace, now });
  return (assets: GuidedCreateTaskPromptAssets) => {
    const parts = [
      renderWorkspacePromptTemplate(
        assets.task,
        GUIDED_CREATE_TEMPLATE_KEYS,
        GUIDED_CREATE_TEMPLATE_KEYS,
        values,
      ),
    ];
    // Validate every loaded asset before startup, even when a tail is not yet used.
    const manifest = (intake.images ?? []).map(({ id, mimeType, byteSize, tempPath }) => ({
      id,
      mimeType,
      byteSize,
      sourcePath: tempPath,
    }));
    const keys = ["imageManifestBlock"];
    const imageRetention = renderWorkspacePromptTemplate(assets.imageRetention, keys, keys, {
      imageManifestBlock: renderGuidedCreateTaskLiteralContext(
        JSON.stringify(manifest, null, 2),
        "json",
      ),
    });
    const autostartHandoff = renderWorkspacePromptTemplate(assets.autostartHandoff, [], [], {});
    if (intake.images?.length) parts.push(imageRetention);
    if (intake.autostartImplementation) parts.push(autostartHandoff);
    return parts.join("\n\n");
  };
}

/** Render supplied assets (tests pass the real compiled corpus). */
export function buildGuidedCreateTaskPrompt(
  assets: GuidedCreateTaskPromptAssets,
  input: { intake: GuidedCreateTaskIntake; workspace: WorkspaceSummary; now?: Date },
): string {
  return prepareWorkspaceGuidedCreateTaskPrompt(input)(assets);
}
