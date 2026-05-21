import { invoke } from "@tauri-apps/api/core";

export function piRpcStartSession(sessionId: string, sessionPrompt?: string): Promise<number> {
  return invoke<number>("pi_rpc_start_session", {
    sessionId,
    sessionPrompt: sessionPrompt ?? null,
  });
}

export function piRpcSendInput(sessionId: string, message: string): Promise<void> {
  return invoke<void>("pi_rpc_send_input", { sessionId, message });
}

export function piRpcSendAnswer(
  sessionId: string,
  questionId: string,
  value: string,
): Promise<void> {
  return invoke<void>("pi_rpc_send_answer", { sessionId, questionId, value });
}

export function piRpcSendAbort(sessionId: string): Promise<void> {
  return invoke<void>("pi_rpc_send_abort", { sessionId });
}

export function piRpcSendRaw(sessionId: string, json: string): Promise<void> {
  return invoke<void>("pi_rpc_send_raw", { sessionId, json });
}

export function piRpcCloseSession(sessionId: string): Promise<void> {
  return invoke<void>("pi_rpc_close_session", { sessionId });
}
