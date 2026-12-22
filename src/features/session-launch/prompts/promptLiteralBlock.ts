export function renderPromptLiteralBlock(payload: string, language = "text"): string {
  const runs = payload.match(/`+/g) ?? [];
  const fence = "`".repeat(Math.max(3, ...runs.map((run) => run.length + 1)));
  return `${fence}${language}\n${payload}\n${fence}`;
}
