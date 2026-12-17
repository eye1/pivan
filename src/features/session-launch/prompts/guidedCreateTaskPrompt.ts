export function renderGuidedCreateTaskLiteralContext(payload: string, language = "text"): string {
  const runs = payload.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  return `${fence}${language}\n${payload}\n${fence}`;
}

export function renderGuidedCreateTaskInputContext({
  idea,
  categoryGuidance,
  hasEpicTemplate,
  hasScreenshots,
  blankIdeaOverride,
}: {
  idea: string;
  categoryGuidance: string;
  hasEpicTemplate: boolean;
  hasScreenshots: boolean;
  blankIdeaOverride?: string;
}): string {
  const templateContext = categoryGuidance
    ? `### Selected task template/type — original guidance\n\n${renderGuidedCreateTaskLiteralContext(categoryGuidance)}\n\nEnd of original template/type guidance.\n\n`
    : "";
  const blankIdeaGuidance = hasEpicTemplate
    ? "No additional rough idea was supplied. Use the selected epic-local template guidance to begin clarification and ask only for material missing details; template selection alone is not a complete task contract."
    : hasScreenshots
      ? "No written idea was supplied. Inspect the attached screenshots and ask the operator what outcome they want; images alone are not a complete task contract."
      : "Use the selected task type's guidance to begin clarification and ask only for material missing details; task type selection alone is not a complete task contract.";
  const operatorContext = idea.trim()
    ? renderGuidedCreateTaskLiteralContext(idea.trim())
    : `No operator additions were supplied.\n\nApp guidance (not operator-supplied text): ${blankIdeaOverride ?? blankIdeaGuidance}`;
  return `${templateContext}### Operator additions — rough idea from creation dialog\n\n${operatorContext}\n\nEnd of operator additions.`;
}
