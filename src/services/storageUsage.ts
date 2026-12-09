import { invoke } from "./nativeTransport";
import type { StorageRefreshFacts } from "../shared/schedulerObservations";

interface StorageCategory {
  allocatedBytes: number | null;
  status: "complete" | "partial" | "unavailable";
  issues: number;
  observedAt?: number | null;
  attemptedAt?: number | null;
  attemptStatus?: "complete" | "partial" | "unavailable" | "unvisited";
  retained?: boolean;
  stale?: boolean;
  reasons?: string[];
  provenance?: {
    version: 1;
    oldestAt: number | null;
    newestAt: number | null;
    dueAt: number | null;
    roots: number;
    unknownRoots: number;
    reusedRoots: number;
    historicalRoots: number;
    clockUncertain?: boolean;
  };
}
type WorkspaceStorageCategories = [
  StorageCategory,
  StorageCategory,
  StorageCategory,
  StorageCategory,
  StorageCategory,
  StorageCategory,
];

export interface StorageUsageSnapshot {
  workspaceRoot: string;
  generation: number;
  observedAt: number | null;
  refreshing: boolean;
  stale: boolean;
  durationMs: number;
  scratchDefinition?: string;
  categories: WorkspaceStorageCategories | [...WorkspaceStorageCategories, StorageCategory];
  error: string | null;
  refresh?: StorageRefreshFacts;
}

export function getStorageUsage(): Promise<StorageUsageSnapshot | null> {
  return invoke("get_storage_usage");
}
