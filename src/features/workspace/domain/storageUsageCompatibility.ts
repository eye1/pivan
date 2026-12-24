export const SYSTEM_TEMP_LABEL = "System temp (Pivan)";
export const STORAGE_CATEGORY_LABELS = [
  "Main repos",
  "Worktrees",
  "Task files",
  "Artifacts",
  "Disposable scratches",
  "Other scratches",
  SYSTEM_TEMP_LABEL,
] as const;

type StorageReading = {
  allocatedBytes: number | null;
  observedAt: number | null;
};

export function readStorageCategory<T extends StorageReading>(
  snapshot: { categories: readonly T[] } | null,
  index: number,
) {
  const row = snapshot?.categories[index];
  if (!row) return { row, bytes: null };
  const bytes = row.allocatedBytes;
  if (bytes === null || !Number.isSafeInteger(bytes) || bytes < 0) return { row, bytes: null };
  return { row, bytes: row.observedAt == null ? null : bytes };
}
