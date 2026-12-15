import { invoke } from "./nativeTransport";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";

export type ReadyRequest = {
  eventId: string;
  taskPath: string;
  workspaceRoot: string;
  needsProduction?: boolean;
  lostConsent?: true;
};
export type ReadyOutcome = {
  status: string;
  taskPath?: string;
  message?: string;
  implementationOverrides?: PiSessionOverrides;
};

export function configureTaskAutostart(
  sessionId: string,
  enabled: boolean,
  implementationOverrides?: PiSessionOverrides | null,
) {
  return invoke<ReadyOutcome>("pi_rpc_task_ready", {
    sessionId,
    operation: "configure",
    enabled,
    ...(enabled && implementationOverrides ? { implementationOverrides } : {}),
  });
}

export function pendingTaskReady(sessionId: string, onIdle = false) {
  return invoke<ReadyRequest[]>("pi_rpc_task_ready", {
    sessionId,
    operation: onIdle ? "pending-on-idle" : "pending",
  });
}

export function taskReadyOperation(
  sessionId: string,
  eventId: string,
  operation: "claim" | "idle-claim" | "verify" | "finish" | "warn-if-lost",
  outcome?: string,
) {
  return invoke<ReadyOutcome>("pi_rpc_task_ready", { sessionId, eventId, operation, outcome });
}

export function kanbanStartClaim(taskPath: string, releaseToken?: string) {
  return invoke<string>("kanban_start_claim", { taskPath, releaseToken });
}
