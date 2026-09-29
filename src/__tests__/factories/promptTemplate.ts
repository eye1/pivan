import { readFileSync } from "node:fs";
import type { PromptTemplateId, WorkspacePromptTemplate } from "../../services/promptTemplates";

/** Source-controlled bytes at the native read boundary; rendering stays real. */
export function makeWorkspacePromptTemplate(id: PromptTemplateId): WorkspacePromptTemplate {
  const relativePath = `.agents/prompts/${id}.md`;
  return {
    id,
    relativePath,
    path: `/workspace/${relativePath}`,
    content: readFileSync(`src-tauri/workspace-scaffold/${relativePath}`, "utf8"),
  };
}
