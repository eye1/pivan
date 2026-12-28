import { invoke } from "./nativeTransport";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";

export type CreatorClaim = { sessionId: string; requestId: string };
type CreatorInput = {
  epicId: string;
  idea: string;
  brief?: string | null;
  slug?: string | null;
  taskType?: string | null;
  planningOverrides?: PiSessionOverrides | null;
  autostartImplementation?: boolean;
};
export type CreatorRequest = {
  id: string;
  rpcSessionId: string;
  workspaceRoot: string;
  input: CreatorInput;
};
export type CreatorResult = {
  status: string;
  refusedDuringHelperWait?: boolean;
  requestId: string;
  creatorSessionId?: string;
  message?: string;
};
export function pendingCreatorRequests(): Promise<CreatorRequest[]> {
  return invoke("task_create_session_pending");
}
export function creatorRequestOperation(
  claim: CreatorClaim,
  operation: "claim" | "started" | "uncertain" | "rejected" | "model-refused",
  reason?: string,
): Promise<CreatorResult> {
  return invoke("task_create_session_operation", {
    ...claim,
    operation,
    ...(reason ? { reason } : {}),
  });
}
