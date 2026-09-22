import { invoke } from "@tauri-apps/api/core";

export type SuccessorOutcome = { status: string; message?: string; taskPath?: string };
export type SuccessorRequest = { id: string; taskPath: string; workspaceRoot: string };
export function revokeTaskSuccessor(predecessor: string) {
  return invoke<SuccessorOutcome>("task_chain_revoke", { predecessor });
}

export function pendingTaskSuccessors() {
  return invoke<SuccessorRequest[]>("task_successor_operation", { operation: "pending" });
}
export function taskSuccessorOperation(
  id: string,
  operation: "claim" | "verify" | "begin" | "finish",
  outcome?: "started" | "skipped" | "uncertain",
) {
  return invoke<SuccessorOutcome>("task_successor_operation", { id, operation, outcome });
}
