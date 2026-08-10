import { piRpcSendRaw } from "./piRpc";

const PI_RPC_REQUESTS = {
  getState: { type: "get_state" },
  getSessionStats: { type: "get_session_stats" },
  getCommands: { type: "get_commands" },
  getSettings: { type: "get_settings" },
} as const;

type PiRpcRequest = (typeof PI_RPC_REQUESTS)[keyof typeof PI_RPC_REQUESTS];

function sendPiRpcRequest(sessionId: string, request: PiRpcRequest): void {
  void piRpcSendRaw(sessionId, JSON.stringify(request));
}

export function refreshPiRpcState(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getState);
}

export function refreshPiRpcStats(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getSessionStats);
}

export function refreshPiRpcSessionSnapshot(sessionId: string): void {
  refreshPiRpcState(sessionId);
  refreshPiRpcStats(sessionId);
}

export function refreshPiRpcCommands(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getCommands);
}

export function refreshPiRpcSettings(sessionId: string): void {
  sendPiRpcRequest(sessionId, PI_RPC_REQUESTS.getSettings);
}
