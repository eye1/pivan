import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import { readBundledPromptTemplate } from "../../../services/promptTemplates";
import type { EpicSummary } from "../../../types";
import { buildWorkspaceDefaultsSection } from "./workspaceDefaultsSection";

export async function buildDutySessionPrompt(
  epic: Pick<EpicSummary, "id" | "slug" | "path">,
  workspaceRoot: string,
): Promise<string> {
  const [template, rules, workspaceDefaults] = await Promise.all([
    readBundledPromptTemplate("duty-session"),
    readBundledPromptTemplate("epic-assistant-rules"),
    buildWorkspaceDefaultsSection(workspaceRoot),
  ]);
  const keys = [
    "epicId",
    "epicSlug",
    "epicPath",
    "workspaceRoot",
    "assistantRules",
    "workspaceDefaults",
  ];
  return renderBundledPromptTemplate(template, keys, keys, {
    epicId: epic.id,
    epicSlug: epic.slug,
    epicPath: epic.path,
    workspaceRoot,
    assistantRules: rules.content.trimEnd(),
    workspaceDefaults,
  });
}
