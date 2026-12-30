import { invoke } from "./nativeTransport";

export type ChainNode = { taskPath: string; identity: string; successor: string | null };
export type TaskStartClaim = { sessionId: string; requestId: string };
export type TaskStartResult = {
  status: string;
  refusedDuringHelperWait?: boolean;
  taskPath?: string;
  sessionId?: string;
  role?: "planning" | "implementation" | "review" | "friction";
  action?: "resume" | "review" | "friction" | "approve-chain" | "revoke";
  reviewRequest?: string;
  message?: string;
  selection?: { model?: { provider: string; id: string }; thinkingLevel?: string };
  coordinator?: { sessionId: string; duty: boolean };
};
export function taskChainSnapshot(taskPath: string): Promise<ChainNode[]> {
  return invoke("task_chain_snapshot", { taskPath });
}
export function approveTaskChain(snapshot: ChainNode[]): Promise<TaskStartResult> {
  return invoke("task_chain_approve", { snapshot });
}
export function pendingTaskStarts(): Promise<
  { id: string; workspaceRoot: string; rpcSessionId: string }[]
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
