import { invoke } from "@tauri-apps/api/core";
import type {
  PiRpcActivityEntry,
  PiRpcActivityHydrateRef,
  PiRpcHydratableActivityEntry,
} from "../store/slices/piRpcSlice";
import type { AvailableModel } from "../types/piRpc";

export function piRpcStartSession(sessionId: string, sessionPrompt?: string): Promise<number> {
  return invoke<number>("pi_rpc_start_session", {
    sessionId,
    sessionPrompt: sessionPrompt ?? null,
  });
}

export function piRpcGetAvailableModelsSnapshot(): Promise<{ models: AvailableModel[] }> {
  return invoke<{ models: AvailableModel[] }>("pi_rpc_get_available_models_snapshot");
}

export function piRpcGetSettingsSnapshot(): Promise<{ settings: Record<string, unknown> }> {
  return invoke<{ settings: Record<string, unknown> }>("pi_rpc_get_settings_snapshot");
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

export function piRpcFindSessionPathByName(name: string): Promise<string | null> {
  return invoke<string | null>("pi_rpc_find_session_path_by_name", { name });
}

export function piRpcLoadSessionActivity(
  sessionPath: string,
  stopMessageId?: string,
): Promise<{ sessionPath: string; entries: PiRpcActivityEntry[] }> {
  return invoke<{ sessionPath: string; entries: PiRpcActivityEntry[] }>(
    "pi_rpc_load_session_activity",
    { sessionPath, stopMessageId: stopMessageId ?? null },
  );
}

export function piRpcHydrateActivityEntry(
  hydrateRef: PiRpcActivityHydrateRef,
  originalType: string,
): Promise<{ sessionPath: string; entry: PiRpcHydratableActivityEntry }> {
  return invoke<{ sessionPath: string; entry: PiRpcHydratableActivityEntry }>(
    "pi_rpc_hydrate_activity_entry",
    { hydrateRef, originalType },
  );
}

export function piRpcCloseSession(sessionId: string): Promise<void> {
  return invoke<void>("pi_rpc_close_session", { sessionId });
}
