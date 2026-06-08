import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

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
