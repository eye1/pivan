import type { AvailableModel } from "../../../types/piRpc";

import { formatPiModelLabel, type DefaultPiModel } from "../../../shared/piModel";
export { formatPiModelLabel, type DefaultPiModel } from "../../../shared/piModel";

function findAvailablePiModel(models: AvailableModel[], requested: DefaultPiModel) {
  return (
    models.find((model) => model.provider === requested.provider && model.id === requested.id) ??
    null
  );
}

function formatErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function applyDefaultPiModelPreference({
  sessionId,
  defaultModel,
  getAvailableModels,
  sendRaw,
  sendRawAndWaitForResponse,
}: {
  sessionId: string;
  defaultModel: DefaultPiModel | null | undefined;
  getAvailableModels: () => Promise<{ models: AvailableModel[] }>;
  sendRaw?: (sessionId: string, json: string) => Promise<void>;
  sendRawAndWaitForResponse: (sessionId: string, json: string, commands: string[]) => Promise<void>;
}): Promise<{ applied: boolean; modelLabel: string | null; warning: string | null }> {
  if (!defaultModel) return { applied: false, modelLabel: null, warning: null };

  const label = formatPiModelLabel(defaultModel);
  let models: AvailableModel[];
  try {
    const snapshot = await getAvailableModels();
    models = snapshot.models ?? [];
  } catch (error) {
    return {
      applied: false,
      modelLabel: null,
      warning: `Default Pi model ${label} could not be verified; using Pi default. (${formatErrorMessage(error)})`,
    };
  }

  const available = findAvailablePiModel(models, defaultModel);
  if (!available) {
    return {
      applied: false,
      modelLabel: null,
      warning: `Default Pi model ${label} is unavailable; using Pi default.`,
    };
  }

  try {
    const request = JSON.stringify({
      type: "set_model",
      provider: available.provider,
      modelId: available.id,
    });
    if (sendRaw) {
      await sendRaw(sessionId, request);
    } else {
      await sendRawAndWaitForResponse(sessionId, request, ["set_model"]);
    }
    return { applied: true, modelLabel: label, warning: null };
  } catch (error) {
    return {
      applied: false,
      modelLabel: null,
      warning: `Default Pi model ${label} could not be applied; using Pi default. (${formatErrorMessage(error)})`,
    };
  }
}
