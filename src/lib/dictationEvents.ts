/**
 * Typed Tauri event subscription helpers for dictation events.
 * Pure lib module (no React) — wraps listen() so hooks never own Tauri transport.
 *
 * Follows the same pattern as services/piRpcEvents.ts.
 */
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface DictationResultPayload {
  text: string;
  isFinal: boolean;
}

export function onDictationResult(
  handler: (payload: DictationResultPayload) => void,
): Promise<UnlistenFn> {
  return listen<DictationResultPayload>("dictation-result", (e) => handler(e.payload));
}

export function onDictationError(
  handler: (message: string) => void,
): Promise<UnlistenFn> {
  return listen<string>("dictation-error", (e) => handler(e.payload));
}

export function onToggleDictation(
  handler: () => void,
): Promise<UnlistenFn> {
  return listen("toggle-dictation", () => handler());
}
