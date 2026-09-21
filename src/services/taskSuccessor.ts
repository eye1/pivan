import { invoke } from "@tauri-apps/api/core";

export type SuccessorOutcome = { status: string; message?: string; taskPath?: string };
export type SuccessorRequest = { id: string; taskPath: string; workspaceRoot: string };
export type SuccessorSnapshot = {
  successor?: string;
  enabled?: boolean;
  statuses?: string[];
  messages?: string[];
};

export function configureTaskSuccessor(predecessor: string, successor: string | null) {
  return invoke<SuccessorOutcome>("task_successor_configure", { predecessor, successor });
}
export function taskSuccessorSnapshot(predecessor: string) {
  return invoke<SuccessorSnapshot>("task_successor_operation", {
    operation: "snapshot",
    id: predecessor,
  });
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
