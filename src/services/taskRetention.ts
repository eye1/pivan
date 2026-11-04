import { invoke } from "@tauri-apps/api/core";
import {
  decodeCleanupPreference,
  validCleanupPolicy,
  type CleanupPolicy,
} from "../shared/taskCleanup";

export async function getCleanupPreferences() {
  return decodeCleanupPreference(await invoke<unknown>("get_task_cleanup_preferences"));
}

export async function saveCleanupPreferences(policy: CleanupPolicy, expectedRevision: number) {
  if (
    !validCleanupPolicy(policy) ||
    !Number.isSafeInteger(expectedRevision) ||
    expectedRevision < 0
  )
    throw new Error("Invalid cleanup periods or revision");
  return decodeCleanupPreference(
    await invoke<unknown>("save_task_cleanup_preferences", { policy, expectedRevision }),
  );
}

export function startTaskRetentionScheduler(workspaceRoot: string, runId: string) {
  return invoke<void>("start_task_retention_scheduler", { workspaceRoot, runId });
}

export function stopTaskRetentionScheduler(workspaceRoot: string, runId: string) {
  return invoke<void>("stop_task_retention_scheduler", { workspaceRoot, runId });
}
