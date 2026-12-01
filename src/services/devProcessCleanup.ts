import { invoke } from "./nativeTransport";

export interface DevProcessCleanupResult {
  disabled: boolean;
  stoppedGroupCount: number;
  skippedGroupCount: number;
  reclaimedRssKb: number;
  errors: string[];
  summary: string;
}

export function cleanupStaleDevProcesses(workspaceRoot: string) {
  return invoke<DevProcessCleanupResult>("cleanup_stale_dev_processes", { workspaceRoot });
}
