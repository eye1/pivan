/** Existing non-thinking Pi global configuration controls; no session/default writes. */
export const PI_CONFIG_CONTROLS = {
  compactionEnabled: "Automatic compaction",
  retryEnabled: "Automatic retry",
  hideThinking: "Hide thinking blocks",
  enableSkillCommands: "Enable skill commands",
  autoResizeImages: "Automatically resize images",
  blockImages: "Block images",
} as const;

export type PiConfigControlKey = keyof typeof PI_CONFIG_CONTROLS;
export type PiConfigControls = Record<PiConfigControlKey, boolean>;
export type PiConfigSnapshot = { settings: PiConfigControls };

export function validatedPiConfigSnapshot(value: unknown): PiConfigSnapshot {
  if (!value || typeof value !== "object" || !("settings" in value)) {
    throw new Error("Pi configuration response is missing settings.");
  }
  const settings = value.settings;
  if (!settings || typeof settings !== "object") {
    throw new Error("Pi configuration response has invalid settings.");
  }
  for (const key of Object.keys(PI_CONFIG_CONTROLS)) {
    if (!(key in settings) || typeof Reflect.get(settings, key) !== "boolean") {
      throw new Error(`Pi configuration response has invalid ${key}.`);
    }
  }
  return value as PiConfigSnapshot;
}
