import { piRpcGetSettingsSnapshot, piRpcSendRaw } from "../services/piRpc";

/**
 * T340 — GUI-local default thinking-level preference.
 *
 * Mirrors `defaultPiModel.ts`: a typed preference value, label formatting, and a
 * reusable apply helper. `null` means "Use Pi default" (send no command).
 *
 * Unlike models, thinking levels are a small fixed vocabulary. Pi exposes the
 * supported set via the settings snapshot (`thinkingLevels`); when that is
 * unavailable we fall back to the known supported levels.
 */

/** Known supported thinking levels, used when Pi settings are unavailable. */
const DEFAULT_THINKING_LEVEL_FALLBACK = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
] as const;

/** A saved default thinking level is a plain string; `null` means use Pi default. */
export type DefaultPiThinkingLevel = string | null;

/**
 * Normalize an arbitrary `thinkingLevels` value from the Pi settings snapshot
 * into a deduplicated string list, falling back to the safe default list when
 * empty/invalid. Shared by App Settings, Kanban Start, and the apply helper so
 * there is one canonical chooser source.
 */
export function uniqueThinkingLevels(value: unknown): readonly string[] {
  const levels = Array.isArray(value)
    ? value.filter((candidate): candidate is string => typeof candidate === "string")
    : [];
  return levels.length > 0 ? Array.from(new Set(levels)) : DEFAULT_THINKING_LEVEL_FALLBACK;
}

export function formatPiThinkingLevelLabel(level: DefaultPiThinkingLevel): string {
  return level ?? "Use Pi default";
}

function formatErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Apply the GUI-local default thinking level to a fresh Pi RPC session.
 *
 * - Sends no command when `defaultLevel` is null/empty (Use Pi default).
 * - Validates the saved level against Pi-provided `thinkingLevels` (or the safe
 *   fallback list) before sending. An unavailable/invalid saved level yields a
 *   concise warning and no stale `set_thinking_level` command.
 * - Returns `{applied, warning}` so callers can surface a non-fatal warning
 *   (e.g. the workspace error banner) without blocking session start.
 */
export async function applyDefaultPiThinkingLevelPreference({
  sessionId,
  defaultLevel,
  getSettingsSnapshot = piRpcGetSettingsSnapshot,
  sendRaw = piRpcSendRaw,
}: {
  sessionId: string;
  defaultLevel: DefaultPiThinkingLevel | undefined;
  getSettingsSnapshot?: typeof piRpcGetSettingsSnapshot;
  sendRaw?: typeof piRpcSendRaw;
}): Promise<{ applied: boolean; warning: string | null }> {
  const level = defaultLevel?.trim() || null;
  if (!level) return { applied: false, warning: null };

  let available: readonly string[];
  try {
    const snapshot = await getSettingsSnapshot();
    available = uniqueThinkingLevels(snapshot.settings?.thinkingLevels);
  } catch (error) {
    return {
      applied: false,
      warning: `Default Pi thinking level ${level} could not be verified; using Pi default. (${formatErrorMessage(error)})`,
    };
  }

  if (!available.includes(level)) {
    return {
      applied: false,
      warning: `Default Pi thinking level ${level} is unavailable; using Pi default.`,
    };
  }

  try {
    await sendRaw(sessionId, JSON.stringify({ type: "set_thinking_level", level }));
    return { applied: true, warning: null };
  } catch (error) {
    return {
      applied: false,
      warning: `Default Pi thinking level ${level} could not be applied; using Pi default. (${formatErrorMessage(error)})`,
    };
  }
}
