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

export function onShowAbout(handler: () => void): Promise<UnlistenFn> {
  if (!("__TAURI_INTERNALS__" in window)) {
    return Promise.resolve(() => {});
  }
  return listen("show-about", () => handler());
}
