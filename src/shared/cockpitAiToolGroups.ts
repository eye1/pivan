export type CockpitAiToolGroup = "read" | "write" | "other";
export type CockpitAiToolGroups = Record<CockpitAiToolGroup, boolean>;

export const DEFAULT_COCKPIT_AI_TOOL_GROUPS: CockpitAiToolGroups = {
  read: false,
  write: false,
  other: false,
};

export function classifyCockpitAiToolName(name: string | null | undefined): CockpitAiToolGroup {
  const normalized = (name ?? "").trim().toLowerCase();
  if (normalized === "read") return "read";
  if (normalized === "write" || normalized === "edit") return "write";
  return "other";
}
