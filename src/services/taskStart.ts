import { invoke } from "@tauri-apps/api/core";

export type ChainNode = { taskPath: string; identity: string; successor: string | null };
export type TaskStartClaim = { sessionId: string; requestId: string };
export type TaskStartResult = { status: string; taskPath?: string; message?: string };
export function taskChainSnapshot(taskPath: string): Promise<ChainNode[]> {
  return invoke("task_chain_snapshot", { taskPath });
}
export function approveTaskChain(snapshot: ChainNode[]): Promise<TaskStartResult> {
  return invoke("task_chain_approve", { snapshot });
}
export function pendingTaskStarts(): Promise<
  {
    id: string;
    workspaceRoot: string;
    rpcSessionId: string;
    kind?: "start" | "continue" | "check" | "recover";
    taskPath?: string;
  }[]
> {
  return invoke("task_start_pending");
}
export function taskStartOperation(
  claim: TaskStartClaim,
  operation: "claim" | "verify" | "finish",
  outcome?: string,
): Promise<TaskStartResult> {
  return invoke("task_start_operation", { ...claim, operation, outcome: outcome ?? null });
}
