/**
 * Typed Tauri invoke wrappers for dictation commands.
 * Hooks must never call invoke() directly — go through services/ instead.
 */
import { invoke } from "@tauri-apps/api/core";

export function startDictation(): Promise<void> {
  return invoke("start_dictation");
}

export function stopDictation(): Promise<void> {
  return invoke("stop_dictation");
}
