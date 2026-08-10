import type { AvailableModel } from "../types/piRpc";

export type PiThinkingLevel = string;

export interface PiThinkingLevelPreview {
  levels: readonly PiThinkingLevel[];
  exact: boolean;
  reason: string | null;
}

const MAX_THINKING_LEVELS = 32;
const MAX_THINKING_LEVEL_LENGTH = 64;

export function normalizePiThinkingLevels(value: unknown): readonly PiThinkingLevel[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_THINKING_LEVELS) {
    return null;
  }

  const levels: PiThinkingLevel[] = [];
  for (const candidate of value) {
    if (typeof candidate !== "string") return null;
    const level = candidate.trim();
    if (!level || level.length > MAX_THINKING_LEVEL_LENGTH) return null;
    if (!levels.includes(level)) levels.push(level);
  }
  return levels.length > 0 ? levels : null;
}

function modelArrayField(model: AvailableModel, key: string): readonly PiThinkingLevel[] | null {
  return normalizePiThinkingLevels((model as Record<string, unknown>)[key]);
}

export function getModelThinkingLevelPreview(
  model: AvailableModel | null | undefined,
): PiThinkingLevelPreview {
  if (!model) {
    return { levels: [], exact: false, reason: "No model is selected." };
  }

  const explicitLevels =
    modelArrayField(model, "thinkingLevels") ?? modelArrayField(model, "availableThinkingLevels");
  if (explicitLevels) {
    return { levels: explicitLevels, exact: true, reason: null };
  }

  if (model.reasoning === false) {
    return { levels: ["off"], exact: true, reason: null };
  }

  return {
    levels: [],
    exact: false,
    reason:
      "Pi did not return exact thinking capabilities for this model; levels will be verified after session start.",
  };
}

export function thinkingLevelListIncludes(
  levels: readonly PiThinkingLevel[] | null | undefined,
  level: PiThinkingLevel,
): boolean {
  return Boolean(levels?.includes(level));
}
