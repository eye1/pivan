import type { PiCompactionOutcome } from "../../../shared/pi";
import type { PiSessionDelivery } from "../../../shared/piSessionDelivery";
import type { PiSessionPathFact } from "../../../shared/piSessionIdentity";
import type { PiRpcDiffPayload } from "../../../types/piRpcDiff";

export interface SessionFacts {
  responseMeasurementReceived(payload: {
    sessionId: string;
    measurement: import("../../../shared/piResponseMeasurement").PiResponseMeasurement;
    receivedAt: number;
  }): void;
  compactionEnded(payload: PiCompactionOutcome): void;
  compactionStarted(payload: { sessionId: string; reason: string }): void;
  messageFinalized(payload: {
    sessionId: string;
    text?: string;
    thinking?: string;
    appendIfMissing?: boolean;
    messageId?: string;
    failure?: string | null;
    outcomeKey?: string;
    transientConnection?: boolean;
  }): void;
  questionReceived(payload: {
    sessionId: string;
    id: string;
    method: string;
    title?: string;
    options?: string[];
    message?: string;
  }): void;
  sessionConnected(payload: string): void;
  sessionDisconnected(payload: string): void;
  sessionError(payload: { sessionId: string; message: string; quiet?: boolean }): void;
  sessionDiagnostic(payload: {
    sessionId: string;
    message: string;
    affectsOutcome?: boolean;
    debugOnly?: boolean;
  }): void;
  textReceived(payload: { sessionId: string; delta: string }): void;
  thinkingEnded(payload: string): void;
  thinkingReceived(payload: { sessionId: string; delta: string }): void;
  statusReceived(payload: {
    sessionId: string;
    status: string;
    delivery?: PiSessionDelivery;
    running?: boolean;
    debugOnly?: boolean;
    connectionRecovery?: "waiting" | "resuming" | "cleared" | "fallback";
  }): void;
  toolCallUpdate(payload: { sessionId: string; id: string; name: string; input: string }): void;
  toolOutputUpdated(payload: {
    sessionId: string;
    toolUseId: string;
    content: string;
    toolName?: string;
    emptyPartial?: boolean;
    originOnly?: boolean;
    origin?: import("../../../shared/toolLogOrigin").ToolLogOrigin;
  }): void;
  toolUseEnded(payload: {
    sessionId: string;
    toolUseId: string;
    content: string;
    isError: boolean;
    durationMs?: number;
    toolName?: string;
    filePath?: string;
    diffPayload?: PiRpcDiffPayload;
    origin?: import("../../../shared/toolLogOrigin").ToolLogOrigin;
    inferredReads?: import("../../../shared/inferredReads").InferredRead[];
  }): void;
  toolUseStarted(payload: { sessionId: string; id: string; name: string; input: unknown }): void;
  responsePhaseChanged(payload: {
    sessionId: string;
    phase: "started" | "output" | "ended" | "paused";
    timingWait?: boolean;
  }): void;
  inputDispositionReceived(payload: {
    sessionId: string;
    requestId: string;
    disposition: "started" | "queued" | "handled";
  }): void;
  queueUpdated(payload: { sessionId: string; steeringCount: number; followUpCount: number }): void;
  queueCleared(payload: {
    sessionId: string;
    requestId: string;
    steering: string[];
    followUp: string[];
  }): void;
  queueClearFailed(payload: { sessionId: string; requestId: string }): void;
  promptRejected(payload: { sessionId: string; requestId: string }): void;
  turnIdle(payload: string, aborted?: boolean): void;
  turnRunning(payload: string): void;
  agentBusy(payload: { sessionId: number }): void;
  agentIdle(payload: { sessionId: number }): void;
  harnessSessionEnded(payload: { sessionId: number }): void;
  cockpitSessionRemoved(payload: number): void;
  clearActivity(payload: string): void;
  sessionIdentityChanged(payload: string): void;
  sessionPathUpdated(payload: PiSessionPathFact & { sessionId: string }): void;
  watcherWaitingChanged(payload: {
    sessionId: string;
    watcher?: "coordinator" | "duty";
    text?: string;
  }): void;
}
