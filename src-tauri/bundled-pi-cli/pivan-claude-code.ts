import { isModelType, type AnyModel, type Provider } from "@earendil-works/pi-ai";
import { getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import claudeCode from "./node_modules/@earendil-works/pi-claude-code/src/index.ts";

const currentModels = new Map(
  getBuiltinModels("anthropic")
    .filter(({ id }) => id === "claude-opus-5-6" || id === "claude-sonnet-5-6")
    .map((model) => [model.id, model]),
);

function currentMetadata(model: AnyModel): AnyModel {
  if (model.provider !== "claude-code" || !isModelType(model, "chat")) return model;
  const current = currentModels.get(model.id);
  if (!current) return model;
  const { contextWindow, maxTokens, cost } = current;
  return { ...model, contextWindow, maxTokens, cost: { ...cost } };
}

export default function pivanClaudeCode(pi: ExtensionAPI) {
  claudeCode(
    Object.assign(Object.create(pi), {
      registerProvider(provider: Provider) {
        const refresh = provider.refreshModels;
        if (!refresh) return pi.registerProvider(provider);
        pi.registerProvider({
          ...provider,
          refreshModels(context) {
            const { stored } = context;
            return refresh.call(
              provider,
              stored
                ? {
                    ...context,
                    stored: { ...stored, models: stored.models.map(currentMetadata) },
                  }
                : context,
            );
          },
        });
      },
    }),
  );
}
