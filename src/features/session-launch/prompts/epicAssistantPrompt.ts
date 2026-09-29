import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import type { EpicSummary } from "../../../types";

export async function buildWorkspaceEpicAssistantPrompt({
  epic,
  workspaceRoot,
}: {
  epic: Pick<EpicSummary, "id" | "slug" | "path" | "statusText">;
  workspaceRoot: string | null | undefined;
}): Promise<string> {
  const template = await readWorkspacePromptTemplate("epic-assistant");
  const reposPath = `${epic.path}/repos.md`;
  return renderWorkspacePromptTemplate(
    template,
    ["epicId", "epicSlug", "epicPath", "epicStatus", "workspaceRoot", "reposPath"],
    ["epicId", "epicSlug", "epicPath", "epicStatus", "workspaceRoot", "reposPath"],
    {
      epicId: epic.id,
      epicSlug: epic.slug,
      epicPath: epic.path,
      epicStatus: epic.statusText || "unknown",
      workspaceRoot: workspaceRoot || "not loaded",
      reposPath,
    },
  );
}
