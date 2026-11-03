import { invoke } from "@tauri-apps/api/core";

interface StorageCategory {
  allocatedBytes: number | null;
  status: "complete" | "partial" | "unavailable";
  issues: number;
  /** Missing metadata from legacy inputs must not make an incomplete zero fresh. */
  observedAt?: number | null;
  attemptedAt?: number | null;
  attemptStatus?: "complete" | "partial" | "unavailable" | "unvisited";
  retained?: boolean;
  stale?: boolean;
  reasons?: string[];
}
export interface StorageUsageSnapshot {
  workspaceRoot: string;
  generation: number;
  observedAt: number | null;
  refreshing: boolean;
  stale: boolean;
  durationMs: number;
  /** Missing/unknown legacy semantics cannot be relabeled as physical scratch values. */
  scratchDefinition?: string;
  /** Native order: main repos, worktrees, epics, artifacts, disposable, other. */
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
