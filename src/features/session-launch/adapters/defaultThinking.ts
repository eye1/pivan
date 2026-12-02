import {
  piRpcGetAvailableThinkingLevels,
  piRpcGetSettingsSnapshot,
  piRpcSendRawAndWaitForResponse,
} from "../../../services/piRpc";
import { normalizePiThinkingLevels } from "../../../lib/piThinkingCapabilities";

import {
  applyPiThinkingLevelForActiveModel as applyThinking,
  type DefaultPiThinkingLevel,
} from "../application/thinkingPreference";
export type { DefaultPiThinkingLevel } from "../application/thinkingPreference";

function uniqueThinkingLevels(value: unknown): readonly string[] {
  return normalizePiThinkingLevels(value) ?? [];
}

type ThinkingPreferenceInput = Parameters<typeof applyThinking>[0];
export function applyPiThinkingLevelForActiveModel(
  input: Omit<ThinkingPreferenceInput, "getAvailableThinkingLevels" | "sendRawAndWaitForResponse"> &
    Partial<
      Pick<ThinkingPreferenceInput, "getAvailableThinkingLevels" | "sendRawAndWaitForResponse">
    >,
) {
  return applyThinking({
    ...input,
    getAvailableThinkingLevels: input.getAvailableThinkingLevels ?? piRpcGetAvailableThinkingLevels,
    sendRawAndWaitForResponse: input.sendRawAndWaitForResponse ?? piRpcSendRawAndWaitForResponse,
  });
}

export async function applyDefaultPiThinkingLevelPreference({
  sessionId,
  defaultLevel,
  modelLabel,
  getAvailableThinkingLevels,
  getSettingsSnapshot,
  sendRaw,
  sendRawAndWaitForResponse,
}: {
  sessionId: string;
  defaultLevel: DefaultPiThinkingLevel | undefined;
  modelLabel?: string | null;
  getAvailableThinkingLevels?: typeof piRpcGetAvailableThinkingLevels;
  getSettingsSnapshot?: typeof piRpcGetSettingsSnapshot;
  sendRaw?: (sessionId: string, json: string) => Promise<void>;
  sendRawAndWaitForResponse?: typeof piRpcSendRawAndWaitForResponse;
}): Promise<{ applied: boolean; warning: string | null }> {
  const capabilityReader =
    getAvailableThinkingLevels ??
    (getSettingsSnapshot
      ? async () => ({
          levels: [...uniqueThinkingLevels((await getSettingsSnapshot()).settings?.thinkingLevels)],
        })
      : piRpcGetAvailableThinkingLevels);
  const sender =
    sendRawAndWaitForResponse ??
    (sendRaw
      ? async (sid: string, json: string) => {
          await sendRaw(sid, json);
        }
      : piRpcSendRawAndWaitForResponse);

  return applyPiThinkingLevelForActiveModel({
    sessionId,
    requestedLevel: defaultLevel,
    requestLabel: "Default Pi thinking level",
    modelLabel,
    getAvailableThinkingLevels: capabilityReader,
    sendRawAndWaitForResponse: sender,
  });
}
