import { invoke } from "@tauri-apps/api/core";

export function startTaskRetentionScheduler(workspaceRoot: string, runId: string) {
  return invoke<void>("start_task_retention_scheduler", { workspaceRoot, runId });
}

export function stopTaskRetentionScheduler(workspaceRoot: string, runId: string) {
  return invoke<void>("stop_task_retention_scheduler", { workspaceRoot, runId });
}
