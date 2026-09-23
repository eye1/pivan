/** Saved preference contract shared by launch and app settings. */
export type DefaultPiThinkingLevel = string | null;

export function formatPiThinkingLevelLabel(level: DefaultPiThinkingLevel): string {
  return level ?? "Use Pi default";
}

export function normalizeThinkingLevel(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
