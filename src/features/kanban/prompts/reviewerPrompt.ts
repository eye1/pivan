import type { KanbanTask } from "../domain/runContract";
import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import { readBundledPromptTemplate } from "../../../services/promptTemplates";
import { renderPromptLiteralBlock } from "../../session-launch/prompts/promptLiteralBlock";

export async function renderWorkspaceReviewerPrompt(task: KanbanTask, request: string) {
  const values = {
    taskId: task.id,
    taskSlug: task.slug,
    taskPath: task.path,
    requestBlock: renderPromptLiteralBlock(request),
  };
  const keys = Object.keys(values);
  return renderBundledPromptTemplate(
    await readBundledPromptTemplate("task-reviewer"),
    keys,
    keys,
    values,
  );
}
