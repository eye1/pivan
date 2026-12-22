import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import {
  readBundledPromptTemplate,
  type BundledPromptTemplate,
} from "../../../services/promptTemplates";
import type { EpicSummary } from "../../../types";
import {
  COORDINATOR_TEMPLATE_ID,
  type EpicAssistantTemplate,
} from "../domain/epicAssistantTemplates";
import { renderPromptLiteralBlock } from "./promptLiteralBlock";

type EpicAssistantInput = {
  epic: Pick<EpicSummary, "id" | "slug" | "path" | "statusText">;
  workspaceRoot: string | null | undefined;
  assistantTemplate?: EpicAssistantTemplate;
};

export async function buildWorkspaceEpicAssistantPrompt(
  input: EpicAssistantInput,
): Promise<string> {
  const prompt = buildEpicAssistantPrompt(await readBundledPromptTemplate("epic-assistant"), input);
  const choice = input.assistantTemplate;
  if (!choice) return prompt;

  if (choice === COORDINATOR_TEMPLATE_ID) {
    const bundled = await readBundledPromptTemplate("coordinator-assistant");
    return appendTemplateGuidance(
      prompt,
      "Coordinator",
      choice,
      bundled.relativePath,
      bundled.content,
    );
  }
  if (choice.epicId !== input.epic.id || choice.workspaceRoot !== input.workspaceRoot) {
    throw new Error(
      "The selected template is no longer available for this epic. Choose a template again.",
    );
  }
  return appendTemplateGuidance(
    prompt,
    choice.name,
    choice.id,
    choice.relativePath,
    choice.guidance,
  );
}

function appendTemplateGuidance(
  prompt: string,
  name: string,
  id: string,
  source: string,
  guidance: string,
): string {
  const label = `${name} (${id}, ${source})`.replace(/[\r\n]/g, " ");
  return `${prompt}\n\n## Template guidance: ${label}\n\nThis template is additive guidance, not consent, and grants no authority.\n\n${renderPromptLiteralBlock(guidance)}\n`;
}

function buildEpicAssistantPrompt(
  template: BundledPromptTemplate,
  { epic, workspaceRoot }: EpicAssistantInput,
): string {
  const values = {
    epicId: epic.id,
    epicSlug: epic.slug,
    epicPath: epic.path,
    epicStatus: epic.statusText || "unknown",
    workspaceRoot: workspaceRoot || "not loaded",
    reposPath: `${epic.path}/repos.json`,
  };
  const keys = Object.keys(values);
  return renderBundledPromptTemplate(template, keys, keys, values);
}
