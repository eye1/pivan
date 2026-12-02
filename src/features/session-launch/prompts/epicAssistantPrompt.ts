import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import {
  readBundledPromptTemplate,
  type BundledPromptTemplate,
} from "../../../services/promptTemplates";
import type { EpicSummary } from "../../../types";

type EpicAssistantInput = {
  epic: Pick<EpicSummary, "id" | "slug" | "path" | "statusText">;
  workspaceRoot: string | null | undefined;
};

export async function buildWorkspaceEpicAssistantPrompt(
  input: EpicAssistantInput,
): Promise<string> {
  return buildEpicAssistantPrompt(await readBundledPromptTemplate("epic-assistant"), input);
}

/** @public */
export function buildEpicAssistantPrompt(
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
