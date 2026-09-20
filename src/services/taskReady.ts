import { invoke } from "@tauri-apps/api/core";

export type ReadyRequest = { eventId: string; taskPath: string; workspaceRoot: string };
export type ReadyOutcome = { status: string; taskPath?: string; message?: string };

export function configureTaskAutostart(sessionId: string, enabled: boolean) {
  return invoke<ReadyOutcome>("pi_rpc_task_ready", { sessionId, operation: "configure", enabled });
}

export function pendingTaskReady(sessionId: string) {
  return invoke<ReadyRequest[]>("pi_rpc_task_ready", { sessionId, operation: "pending" });
}

export function taskReadyOperation(
  sessionId: string,
  eventId: string,
  operation: "claim" | "verify" | "finish",
  outcome?: string,
) {
  return invoke<ReadyOutcome>("pi_rpc_task_ready", { sessionId, eventId, operation, outcome });
}

export function kanbanStartClaim(taskPath: string, releaseToken?: string) {
  return invoke<string>("kanban_start_claim", { taskPath, releaseToken });
}
