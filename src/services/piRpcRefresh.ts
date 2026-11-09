import { piRpcSendRaw } from "./piRpc";

const PI_RPC_REQUESTS = {
  getState: { type: "get_state" },
  getSessionStats: { type: "get_session_stats" },
  getCommands: { type: "get_commands" },
  getSettings: { type: "get_settings" },
} as const;

type PiRpcRequest = (typeof PI_RPC_REQUESTS)[keyof typeof PI_RPC_REQUESTS];

// One bounded IO high-water mark, not rendered usage or per-session history.
let contextUsageSequence = 0;

function sendPiRpcRequest(sessionId: string, request: PiRpcRequest): void {
  const correlated = request.type === "get_state" || request.type === "get_session_stats";
  void piRpcSendRaw(
    sessionId,
    JSON.stringify(
      correlated ? { ...request, id: `context-usage-${++contextUsageSequence}` } : request,
    ),
  );
}

/** Read-only probe; send acceptance is not a runtime-state response. */
export function probePiRpcState(sessionId: string): {
  requestId: string;
  sent: Promise<void>;
} {
  const requestId = `quiet-state-${crypto.randomUUID()}`;
  return {
    requestId,
    sent: piRpcSendRaw(sessionId, JSON.stringify({ type: "get_state", id: requestId })),
  };
}

/** Correlated read-only context commands. Never requests a provider or mutates context. */
export function sendPiContextRead(
  sessionId: string,
  command: "get_state" | "get_messages" | "get_session_stats",
  requestId: string,
): Promise<void> {
  return piRpcSendRaw(sessionId, JSON.stringify({ type: command, id: requestId }));
}

function refreshPiRpcState(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getState);
}

export function refreshPiRpcStats(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getSessionStats);
}

/** Returns the IO boundary preceding these reads, for compaction freshness fencing. */
export function refreshPiRpcSessionSnapshot(sessionId: string): number {
  const boundary = contextUsageSequence;
  refreshPiRpcState(sessionId);
  refreshPiRpcStats(sessionId);
  return boundary;
}

export function refreshPiRpcCommands(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getCommands);
}

export function refreshPiRpcSettings(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getSettings);
}
