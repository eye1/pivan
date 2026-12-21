const PIVAN_STORAGE_PREFIX = "pivan.";

export function getPivanStorageItem(suffix: string): string | null {
  try {
    return globalThis.localStorage?.getItem(`${PIVAN_STORAGE_PREFIX}${suffix}`) ?? null;
  } catch {
    return null;
  }
}

function updateOptionalPreferenceStorage(update: (storage: Storage) => void): void {
  try {
    const storage = globalThis.localStorage;
    if (storage) update(storage);
  } catch {
    return;
  }
}

export function setPivanStorageItem(suffix: string, value: string): void {
  updateOptionalPreferenceStorage((storage) => {
    storage.setItem(`${PIVAN_STORAGE_PREFIX}${suffix}`, value);
  });
}

export function removePivanStorageItem(suffix: string): void {
  updateOptionalPreferenceStorage((storage) => {
    storage.removeItem(`${PIVAN_STORAGE_PREFIX}${suffix}`);
  });
}
