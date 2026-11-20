/** Debug browser tool refinement: a closed three-group split of tool calls by projected name. */
export type CockpitAiToolGroup = "read" | "write" | "other";
export type CockpitAiToolGroups = Record<CockpitAiToolGroup, boolean>;

/** Tool types are opt-in like the other non-assistant categories. */
export const DEFAULT_COCKPIT_AI_TOOL_GROUPS: CockpitAiToolGroups = {
  read: false,
  write: false,
  other: false,
};

/**
 * Name-only classification: Read is `read`, Write/Edit is `write` or `edit`
 * (case-insensitive) and everything else, including Bash and unknown names, is Other.
 * Commands, paths and outputs are never inspected.
 */
export function classifyCockpitAiToolName(name: string | null | undefined): CockpitAiToolGroup {
  const normalized = (name ?? "").trim().toLowerCase();
  if (normalized === "read") return "read";
  if (normalized === "write" || normalized === "edit") return "write";
  return "other";
}
