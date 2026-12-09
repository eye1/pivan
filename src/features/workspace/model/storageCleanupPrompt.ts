import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import type { BundledPromptTemplate } from "../../../services/promptTemplates";
import type { StorageUsageSnapshot } from "../../../services/storageUsage";
import {
  readStorageCategory,
  STORAGE_CATEGORY_LABELS,
  SYSTEM_TEMP_LABEL,
} from "../domain/storageUsageCompatibility";

const KEYS = ["workspaceRoot", "repositoriesRoot", "storageSnapshotJson"] as const;

export function buildStorageCleanupPrompt(
  template: BundledPromptTemplate,
  {
    workspaceRoot,
    repositoriesRoot,
    snapshot,
    storageError,
  }: {
    workspaceRoot: string;
    repositoriesRoot?: string;
    snapshot: StorageUsageSnapshot | null;
    storageError?: boolean;
  },
) {
  const current = snapshot?.workspaceRoot === workspaceRoot ? snapshot : null;
  const categories = STORAGE_CATEGORY_LABELS.flatMap((label, index) => {
    if (label === "Task files" || label === SYSTEM_TEMP_LABEL) return [];
    const { row, bytes } = readStorageCategory(current, index);
    const status =
      bytes === null
        ? row?.status === "partial"
          ? "partial"
          : "unavailable"
        : row?.retained
          ? "retained"
          : current?.stale || row?.stale || storageError
            ? "stale"
            : (row?.status ?? "unavailable");
    return [{ label, bytes, status }];
  });
  return renderBundledPromptTemplate(template, KEYS, KEYS, {
    workspaceRoot: JSON.stringify(workspaceRoot),
    repositoriesRoot: JSON.stringify(repositoriesRoot || "unknown"),
    storageSnapshotJson: JSON.stringify(categories),
  });
}
