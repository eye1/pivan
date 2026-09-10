import { invoke } from "@tauri-apps/api/core";
import type { WorkspaceSelectionDiagnostics } from "../types/workspaceSelectionDiagnostics";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

interface PiRuntimeComponentDiagnostic {
  status: string;
  path: string | null;
  version: string | null;
  reason: string | null;
}

interface PiRuntimeDiagnostics {
  activeSource: string;
  overrideSource: string | null;
  bundledPackage: string;
  bundledExpectedVersion: string;
  bundled: PiRuntimeComponentDiagnostic;
  system: PiRuntimeComponentDiagnostic;
  node: PiRuntimeComponentDiagnostic;
  npmRole: string;
}

export interface AboutInfo {
  appName: string;
  packageName: string;
  version: string;
  buildMode: string;
  commitSha: string | null;
  workspaceRoot: string | null;
  devInstanceId: string | null;
  devPort: string | null;
  devBridgePort: string | null;
  os: string;
  arch: string;
  pid: number;
  piRuntime: PiRuntimeDiagnostics;
  workspaceSelectionDiagnostics?: WorkspaceSelectionDiagnostics;
}

export interface RuntimeToolDiagnostic {
  id: "node" | "python" | "pi" | "gh" | "git" | "npm";
  label: string;
  source: string;
  version: string | null;
  path: string | null;
  status: string;
  reason: string | null;
}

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
