import { guidedCreateTaskCategoryGuidance } from "../../../lib/guidedTaskCreation";

export { guidedCreateTaskCategoryGuidance };

// Fenced literal payloads keep Markdown-like content from obscuring input ownership.
// Choose a fence longer than any payload run so supplied delimiters stay literal.
export function renderGuidedCreateTaskLiteralContext(payload: string, language = "text"): string {
  const runs = payload.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  return `${fence}${language}\n${payload}\n${fence}`;
}

export function renderGuidedCreateTaskInputContext({
  idea,
  categoryGuidance,
  hasEpicTemplate = false,
}: {
  idea: string;
  categoryGuidance: string;
  hasEpicTemplate?: boolean;
}): string {
  const templateContext = categoryGuidance
    ? `### Selected task template/type — original guidance\n\n${renderGuidedCreateTaskLiteralContext(categoryGuidance)}\n\nEnd of original template/type guidance.\n\n`
    : "";
  const operatorContext = idea.trim()
    ? `${renderGuidedCreateTaskLiteralContext(idea.trim())}\n\nEnd of operator additions.`
    : `No operator additions were supplied.\n\nApp guidance (not operator-supplied text): ${
        hasEpicTemplate
          ? "No additional rough idea was supplied. Use the selected epic-local template guidance to begin clarification and ask only for material missing details; template selection alone is not a complete task contract."
          : "No written idea was supplied. Inspect the attached screenshots and ask the operator what outcome they want; images alone are not a complete task contract."
      }\n\nEnd of operator additions.`;
  return `${templateContext}### Operator additions — rough idea from creation dialog\n\n${operatorContext}`;
}
