import {
  renderBundledPromptTemplate,
  type PromptRenderValues,
} from "../../../lib/bundledPromptRenderer";
import type { BundledPromptTemplate } from "../../../services/promptTemplates";
import type { EpicSummary, WorkspaceSummary } from "../../../types";
import {
  GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY,
  validateGuidedCreateTaskIntake,
} from "../model/guidedCreateTaskIntake";
import {
  guidedCreateTaskCategoryGuidance,
  guidedCreateTaskCategoryLabel,
  guidedCreateTaskCategorySpec,
  type GuidedCreateTaskIntake,
} from "./guidedTaskCreation";
import {
  renderGuidedCreateTaskLiteralContext,
  renderGuidedCreateTaskInputContext,
} from "./guidedCreateTaskPrompt";

export type GuidedCreateTaskPromptAssets = {
  task: BundledPromptTemplate;
  imageRetention: BundledPromptTemplate;
  autostartHandoff: BundledPromptTemplate;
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
  "sessionGoal",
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
  const launchContext = [
    `Started: ${now.toISOString()}`,
    `Task template: ${templateSummary}${frictionLookbackLine}`,
    `Target: ${targetSummary}`,
  ];
  if (intake.proposedSlug)
    launchContext.push(`Proposed slug (caller hint, refinable): ${intake.proposedSlug}`);
  const isRetrospective = intake.category === GUIDED_CREATE_TASK_RETROSPECTIVE_CATEGORY;
  return {
    sessionGoal: isRetrospective
      ? "Start a read-only Epic retrospective of the selected existing epic using the supplied type guidance. Report the review in this conversation before forming any tickets. The creation instructions below (including the no-separate-final-approval rule) apply only to specific follow-ups the operator explicitly agrees to create after seeing the review. Until then, do not call ticket, epic, publication or Start helpers or write task state. Launch input, a slug, autostart, silence and agreement with a finding do not grant creation consent. If no follow-up is agreed, the review may end without a ticket. For agreed follow-ups, use normal duplicate checking, improvement routing and Guided Create."
      : "Clarify the supplied intent, then create the canonical ticket.",
    launchContextBlock: renderGuidedCreateTaskLiteralContext(launchContext.join("\n")),
    workspaceContext: renderGuidedCreateTaskLiteralContext(workspaceContext),
    inputContextBlock: renderGuidedCreateTaskInputContext({
      idea: intake.idea,
      categoryGuidance,
      hasEpicTemplate: Boolean(intake.epicTemplate),
      hasScreenshots: Boolean(intake.images?.length),
      blankIdeaOverride: isRetrospective
        ? "Start with the default bounded review; no narrowing detail is required. Treat any attached screenshots as evidence, not consent."
        : undefined,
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
      renderBundledPromptTemplate(
        assets.task,
        GUIDED_CREATE_TEMPLATE_KEYS,
        GUIDED_CREATE_TEMPLATE_KEYS,
        values,
      ),
    ];
    const manifest = (intake.images ?? []).map(({ id, mimeType, byteSize, tempPath }) => ({
      id,
      mimeType,
      byteSize,
      sourcePath: tempPath,
    }));
    const keys = ["imageManifestBlock"];
    const imageRetention = renderBundledPromptTemplate(assets.imageRetention, keys, keys, {
      imageManifestBlock: renderGuidedCreateTaskLiteralContext(
        JSON.stringify(manifest, null, 2),
        "json",
      ),
    });
    const autostartHandoff = renderBundledPromptTemplate(assets.autostartHandoff, [], [], {});
    if (intake.images?.length) parts.push(imageRetention);
    if (intake.autostartImplementation) parts.push(autostartHandoff);
    return parts.join("\n\n");
  };
}

export function buildGuidedCreateTaskPrompt(
  assets: GuidedCreateTaskPromptAssets,
  input: { intake: GuidedCreateTaskIntake; workspace: WorkspaceSummary; now?: Date },
): string {
  return prepareWorkspaceGuidedCreateTaskPrompt(input)(assets);
}
