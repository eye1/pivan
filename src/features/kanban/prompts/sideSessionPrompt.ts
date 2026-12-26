import type { SideSessionInput } from "../application/runCapabilities";
import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import { readBundledPromptTemplate } from "../../../services/promptTemplates";
import { renderPromptLiteralBlock } from "../../session-launch/prompts/promptLiteralBlock";

export async function renderWorkspaceSideSessionPrompt(input: SideSessionInput) {
  const { task, action } = input;
  const values = {
    taskId: task.id,
    taskSlug: task.slug,
    taskPath: task.path,
    ...(action === "review" ? { requestBlock: renderPromptLiteralBlock(input.request) } : {}),
  };
  const keys = Object.keys(values);
  return renderBundledPromptTemplate(
    await readBundledPromptTemplate(action === "review" ? "task-reviewer" : "task-friction"),
    keys,
    keys,
    values,
  );
}
