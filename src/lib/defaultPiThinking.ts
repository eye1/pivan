import {
  piRpcGetAvailableThinkingLevels,
  piRpcGetSettingsSnapshot,
  piRpcSendRawAndWaitForResponse,
} from "../services/piRpc";
import { normalizePiThinkingLevels, thinkingLevelListIncludes } from "./piThinkingCapabilities";

/** A saved default thinking level is a plain string; `null` means use Pi default. */
export type DefaultPiThinkingLevel = string | null;

/**
 * Normalize a Pi-provided thinking-level list into an ordered, deduplicated list.
 * Invalid, empty, or oversized data returns an empty list: callers must not
 * substitute the historical model-independent vocabulary for a known model.
 */
function uniqueThinkingLevels(value: unknown): readonly string[] {
  return normalizePiThinkingLevels(value) ?? [];
}

export function formatPiThinkingLevelLabel(level: DefaultPiThinkingLevel): string {
  return level ?? "Use Pi default";
}

function formatErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export async function applyPiThinkingLevelForActiveModel({
  sessionId,
  requestedLevel,
  requestLabel = "Pi thinking level",
  modelLabel,
  getAvailableThinkingLevels = piRpcGetAvailableThinkingLevels,
  sendRawAndWaitForResponse = piRpcSendRawAndWaitForResponse,
}: {
  sessionId: string;
  requestedLevel: string | null | undefined;
  requestLabel?: string;
  modelLabel?: string | null;
  getAvailableThinkingLevels?: typeof piRpcGetAvailableThinkingLevels;
  sendRawAndWaitForResponse?: typeof piRpcSendRawAndWaitForResponse;
}): Promise<{ applied: boolean; warning: string | null }> {
  const level = requestedLevel?.trim() || null;
  if (!level) return { applied: false, warning: null };

  let levels: readonly string[];
  try {
    levels = (await getAvailableThinkingLevels(sessionId)).levels;
  } catch (error) {
    return {
      applied: false,
      warning: `${requestLabel} ${level} could not be verified${modelLabel ? ` for ${modelLabel}` : ""}; using Pi default. (${formatErrorMessage(error)})`,
    };
  }

  if (!thinkingLevelListIncludes(levels, level)) {
    return {
      applied: false,
      warning: `${requestLabel} ${level} is unavailable${modelLabel ? ` for ${modelLabel}` : ""}; using Pi default.`,
    };
  }

  try {
    await sendRawAndWaitForResponse(
      sessionId,
      JSON.stringify({ type: "set_thinking_level", level }),
      ["set_thinking_level"],
    );
    return { applied: true, warning: null };
  } catch (error) {
    return {
      applied: false,
      warning: `${requestLabel} ${level} could not be applied; using Pi default. (${formatErrorMessage(error)})`,
    };
  }
}

/**
 * Apply the GUI-local default thinking level to a fresh Pi RPC session after
 * the final model is active. Capability lookup failure is non-fatal.
 */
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
