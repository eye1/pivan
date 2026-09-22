import { thinkingLevelListIncludes } from "../../../lib/piThinkingCapabilities";

/** A saved default thinking level is a plain string; `null` means use Pi default. */
export type DefaultPiThinkingLevel = string | null;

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
  getAvailableThinkingLevels,
  sendRawAndWaitForResponse,
}: {
  sessionId: string;
  requestedLevel: string | null | undefined;
  requestLabel?: string;
  modelLabel?: string | null;
  getAvailableThinkingLevels: (sessionId: string) => Promise<{ levels: readonly string[] }>;
  sendRawAndWaitForResponse: (sessionId: string, json: string, commands: string[]) => Promise<void>;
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
