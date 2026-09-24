import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

import type { AboutInfo, RuntimeToolDiagnostic } from "../shared/diagnostics";
export type { AboutInfo, RuntimeToolDiagnostic } from "../shared/diagnostics";

export function getRuntimeCliTools() {
  return invoke<RuntimeToolDiagnostic[]>("get_runtime_cli_tools");
}

export function getAboutInfo() {
  return invoke<AboutInfo>("get_about_info");
}

export interface WebInspectorStatus {
  available: boolean;
  enabled: boolean;
  reason: string | null;
}

export function getWebInspectorStatus() {
  return invoke<WebInspectorStatus>("get_web_inspector_status");
}

export function setWebInspectorEnabled(enabled: boolean) {
  return invoke<WebInspectorStatus>("set_web_inspector_enabled", { enabled });
}

export function onShowAbout(handler: () => void): Promise<UnlistenFn> {
  if (!("__TAURI_INTERNALS__" in window)) {
    return Promise.resolve(() => {});
  }
  return listen("show-about", () => handler());
}
