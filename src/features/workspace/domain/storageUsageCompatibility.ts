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
  observedAt?: number | null;
  status: string;
};

export function readStorageCategory<T extends StorageReading>(
  snapshot: {
    categories: readonly T[];
    observedAt: number | null;
    scratchDefinition?: string;
  } | null,
  index: number,
) {
  const isScratch = index === 4 || index === 5;
  const row =
    !isScratch || snapshot?.scratchDefinition === "physical-v1"
      ? snapshot?.categories[index]
      : undefined;
  if (!row) return { row, bytes: null };
  const bytes = row.allocatedBytes;
  if (bytes === null || !Number.isSafeInteger(bytes) || bytes < 0) return { row, bytes: null };
  const observed =
    row.observedAt === undefined
      ? row.status === "complete" || bytes > 0
        ? snapshot?.observedAt
        : null
      : row.observedAt;
  return { row, bytes: observed == null ? null : bytes };
}
