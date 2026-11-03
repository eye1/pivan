import { invoke } from "@tauri-apps/api/core";

interface StorageCategory {
  allocatedBytes: number | null;
  status: "complete" | "partial" | "unavailable";
  issues: number;
}
export interface StorageUsageSnapshot {
  workspaceRoot: string;
  generation: number;
  observedAt: number | null;
  refreshing: boolean;
  stale: boolean;
  durationMs: number;
  /** Native order: main repos, worktrees, epics, artifacts, disposable, evidence. */
  categories: [
    StorageCategory,
    StorageCategory,
    StorageCategory,
    StorageCategory,
    StorageCategory,
    StorageCategory,
  ];
  error: string | null;
}

/** Passive process-memory copy. No path input, timer, filesystem IO or scan request. */
export function getStorageUsage(): Promise<StorageUsageSnapshot | null> {
  return invoke("get_storage_usage");
}
