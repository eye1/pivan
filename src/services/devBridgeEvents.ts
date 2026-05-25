import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type DevBridgeCommand =
  | { type: "dispatch"; action?: { type?: string; payload?: unknown } }
  | { type: "open-cockpit" }
  | { type: "toggle-cockpit" }
  | { type: "open-pi-session" }
  | { type: "send-pi-input"; text?: string; sessionId?: string }
  | { type: "click-selector"; selector?: string; index?: number };

export function onDevBridgeCommand(
  handler: (payload: DevBridgeCommand) => void,
): Promise<UnlistenFn> {
  return listen<DevBridgeCommand>("repohub-dev-bridge", (event) => handler(event.payload));
}
