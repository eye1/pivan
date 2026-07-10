const PIVAN_STORAGE_PREFIX = "pivan.";
const LEGACY_STORAGE_PREFIX = "repohub-gui.";

function keysFor(suffix: string) {
  return {
    current: `${PIVAN_STORAGE_PREFIX}${suffix}`,
    legacy: `${LEGACY_STORAGE_PREFIX}${suffix}`,
  };
}

export function getPivanStorageItem(suffix: string): string | null {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return null;

    const { current, legacy } = keysFor(suffix);
    const currentValue = storage.getItem(current);
    if (currentValue !== null) return currentValue;

    const legacyValue = storage.getItem(legacy);
    if (legacyValue === null) return null;

    storage.setItem(current, legacyValue);
    storage.removeItem(legacy);
    return legacyValue;
  } catch {
    return null;
  }
}

export function setPivanStorageItem(suffix: string, value: string): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;

    const { current, legacy } = keysFor(suffix);
    storage.setItem(current, value);
    storage.removeItem(legacy);
  } catch {
    // Preferences and diagnostics remain session-local when storage is unavailable.
  }
}

export function removePivanStorageItem(suffix: string): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;

    const { current, legacy } = keysFor(suffix);
    storage.removeItem(current);
    storage.removeItem(legacy);
  } catch {
    // Preferences and diagnostics remain session-local when storage is unavailable.
  }
}
