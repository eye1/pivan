import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import {
  readWorkspacePromptTemplate,
  type WorkspacePromptTemplate,
} from "../../../services/promptTemplates";
import type { EpicSummary } from "../../../types";

type EpicAssistantInput = {
  epic: Pick<EpicSummary, "id" | "slug" | "path" | "statusText">;
  workspaceRoot: string | null | undefined;
};

export async function buildWorkspaceEpicAssistantPrompt(
  input: EpicAssistantInput,
): Promise<string> {
  return buildEpicAssistantPrompt(await readWorkspacePromptTemplate("epic-assistant"), input);
}

/** @public Synchronous renderer of a supplied template; production uses the async builder. */
export function buildEpicAssistantPrompt(
  template: WorkspacePromptTemplate,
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
  return renderWorkspacePromptTemplate(template, keys, keys, values);
}
