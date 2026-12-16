import { getModelThinkingLevelPreview } from "../../../lib/piThinkingCapabilities";

type ModelKey = { provider: string; id: string };

type ThinkingModel = ModelKey & {
  reasoning?: boolean;
  thinkingLevels?: string[];
  availableThinkingLevels?: string[];
};

export type DefaultThinkingContext = {
  model: ModelKey | null;
  modelLabel: string;
};

export type ThinkingChoicesSnapshot = {
  models: readonly ThinkingModel[];
  warning: string | null;
};

export function defaultThinkingPreview(models: readonly ThinkingModel[], model: ModelKey | null) {
  const target = model
    ? models.find((candidate) => candidate.provider === model.provider && candidate.id === model.id)
    : null;
  return getModelThinkingLevelPreview(target);
}

export function unavailableDefaultThinkingMessage(
  { model, modelLabel }: DefaultThinkingContext,
  reason: string | null,
): string {
  return model
    ? `Thinking choices are unavailable for ${modelLabel}; leave the default unset or it will be verified after session start. ${reason ?? ""}`
    : "Choose a default Pi model before selecting a model-aware default thinking level, or leave thinking at Pi default.";
}
