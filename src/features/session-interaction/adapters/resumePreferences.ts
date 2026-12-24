import {
  piRpcGetAvailableModelsSnapshot,
  piRpcSendRawAndWaitForResponsePayload,
} from "../../../services/piRpc";
import type { PiSessionHistory } from "../../../shared/piActivity";
import { validatedResumeGrouping } from "../../../shared/piSessionIdentity";
import type { AiSessionDefaults } from "../../../store/slices/uiPrefsSlice";
import { piAuthListProviders } from "./piAuth";
import {
  restoreResumePreferences,
  type SavedSessionSettings,
  type ResumeRuntimeState,
} from "../application/resumePreferences";

export type { SavedSessionSettings } from "../application/resumePreferences";

export function resumeDefaultsForHistory(
  defaults: AiSessionDefaults,
  history: PiSessionHistory,
  targetPath: string,
  workspace: Parameters<typeof validatedResumeGrouping>[1],
) {
  const grouping = validatedResumeGrouping(history.savedEpicGrouping, workspace);
  if (history.sessionPath === targetPath) {
    if (grouping?.displayType === "task") return defaults.implementation;
    if (grouping?.displayType === "epic" || grouping?.displayType === "duty") return defaults.epic;
  }
  return defaults.planner;
}

export async function restorePiResumePreferences({
  sessionId,
  savedSettings,
  defaultModel,
  defaultThinking,
  isCurrent = () => true,
}: {
  sessionId: string;
  savedSettings?: SavedSessionSettings;
  defaultModel: SavedSessionSettings["model"] | undefined;
  defaultThinking: string | null | undefined;
  isCurrent?: () => boolean;
}): Promise<void> {
  const request = (type: string, fields: Record<string, unknown> = {}) =>
    piRpcSendRawAndWaitForResponsePayload(
      sessionId,
      JSON.stringify({ type, ...fields, id: crypto.randomUUID() }),
      [type],
    );
  const state = async (): Promise<ResumeRuntimeState> => {
    const response = await request("get_state");
    if (response.success === false)
      throw new Error(
        typeof response.error === "string" ? response.error : "Could not read resumed Pi state.",
      );
    const data = response.data as
      | {
          model?: { provider?: string; id?: string; modelId?: string };
          thinkingLevel?: string;
        }
      | undefined;
    const id = data?.model?.id ?? data?.model?.modelId;
    return {
      model: data?.model?.provider && id ? { provider: data.model.provider, id } : null,
      thinkingLevel: typeof data?.thinkingLevel === "string" ? data.thinkingLevel : null,
    };
  };
  await restoreResumePreferences(
    savedSettings,
    {
      model: defaultModel ?? null,
      thinkingLevel: defaultThinking ?? null,
    },
    {
      state,
      setModel: async (model) => {
        const current = await state();
        if (!isCurrent()) return false;
        if (current.model?.provider === model.provider && current.model.id === model.id)
          return true;
        const auth = await piAuthListProviders();
        if (!isCurrent()) return false;
        if (
          !auth.providers.some(
            (provider) =>
              provider.id === model.provider &&
              (provider.status === "configured" || provider.status === "ambient"),
          )
        )
          return false;
        const { models } = await piRpcGetAvailableModelsSnapshot();
        if (!isCurrent()) return false;
        if (
          !models.some(
            (candidate) => candidate.provider === model.provider && candidate.id === model.id,
          )
        )
          return false;
        return (
          (await request("set_model", { provider: model.provider, modelId: model.id })).success !==
          false
        );
      },
      levels: async () => {
        const response = await request("get_available_thinking_levels");
        const data = response.data as { levels?: unknown } | undefined;
        return response.success !== false && Array.isArray(data?.levels)
          ? data.levels.filter((level): level is string => typeof level === "string")
          : [];
      },
      setThinking: async (level) =>
        (await request("set_thinking_level", { level })).success !== false,
    },
    isCurrent,
  );
}
