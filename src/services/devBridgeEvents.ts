import { invoke, listen, type UnlistenFn } from "./nativeTransport";
import type { StorageSmokeScenario } from "../lib/schedulerObservations";
import type { RenderingRequest } from "../lib/renderingStatus";

export type ScreenshotMethod = "native" | "self-dom";

type ScreenshotRect = { x: number; y: number; width: number; height: number };

export type DevBridgeResult = {
  ok: boolean;
  [key: string]: unknown;
};

type RequestFields = {
  requestId?: string;
  timeoutMs?: number;
  responseTimeoutMs?: number;
};

export type DevBridgeCommand = RequestFields &
  (
    | { type: "dispatch"; action?: { type?: string; payload?: unknown } }
    | { type: "open-cockpit" }
    | { type: "toggle-cockpit" }
    | { type: "open-pi-session" }
    | { type: "close-pi-session"; sessionId?: string }
    | { type: "send-pi-input"; text?: string; sessionId?: string }
    | { type: "open-pi-auth-dialog"; mode?: "login" | "logout"; providerRef?: string }
    | { type: "click-selector"; selector?: string; index?: number }
    | { type: "contextmenu-selector"; selector?: string; index?: number }
    | {
        type: "pointer-selector";
        selector: string;
        event: "pointerover" | "pointerout" | "pointerdown" | "pointerup" | "mousemove";
        x?: number;
        y?: number;
      }
    | { type: "focus-selector"; selector?: string; index?: number }
    | { type: "press-escape-selector"; selector?: string; index?: number }
    | { type: "press-ctrl-c-selector"; selector?: string; index?: number }
    | { type: "press-enter-selector"; selector?: string; index?: number; altKey?: boolean }
    | {
        type: "press-arrow-selector";
        selector?: string;
        index?: number;
        key?: "ArrowUp" | "ArrowDown";
        requireFocus?: boolean;
      }
    | {
        type: "press-editor-shortcut";
        selector?: string;
        index?: number;
        key?: "1" | "2" | "3" | "4" | "5" | "6" | "7" | "N" | "e";
      }
    | { type: "select-text"; selector?: string; index?: number; text?: string }
    | { type: "set-input-value"; selector?: string; index?: number; value?: string }
    | {
        type: "paste-test-image";
        selector?: string;
        index?: number;
        name?: string;
        mimeType?: string;
        dataBase64?: string;
        clipboardText?: string;
      }
    | {
        type: "scroll-selector";
        selector?: string;
        index?: number;
        scrollTop?: number;
        scrollLeft?: number;
        wheelDeltaY?: number;
      }
    | {
        type: "git-background-smoke";
        action: "snapshot" | "disconnect" | "reconnect" | "select";
        workspaceRoot?: string;
      }
    | {
        type: "workspace-drop-smoke";
        expectedInstance: string;
        expectedWorkspace: string;
        action: "enter" | "over" | "drop" | "leave";
        row?: string;
        sources?: string[];
      }
    | { type: "scheduler-smoke"; storageScenario?: StorageSmokeScenario }
    | { type: "protected-report-smoke"; expectedInstance: string }
    | {
        type: "edit-shortcuts-smoke";
        expectedInstance: string;
        expectedWorkspace: string;
        action: "copy-preview" | "select-preview" | "select-field";
      }
    | {
        type: "needs-you-click-smoke";
        expectedInstance: string;
        expectedWorkspace: string;
        sessionId: string;
        task: string | null;
      }
    | {
        type: "reply-copy-smoke";
        expectedInstance: string;
        expectedWorkspace: string;
        surface: "session" | "debug";
        target: "message" | "code";
        index?: number;
        expectedText: string;
      }
    | {
        type: "kanban-velocity-smoke";
        expectedInstance: string;
        zoom?: { startValue: number; endValue: number };
        tooltipIndex?: number;
        completion?: { chart: "type" | "area"; bucket: number; value: number };
      }
    | { type: "get-state" }
    | { type: "get-window-bounds" }
    | {
        type: "set-window-bounds";
        x?: number;
        y?: number;
        width?: number;
        height?: number;
      }
    | { type: "close-window" }
    | { type: "request-quit"; source?: "menu" | "dock" | "close-button" }
    | { type: "get-memory" }
    | { type: "get-dom-stats" }
    | { type: "get-about-info" }
    | ({ type: "get-rendering-status" } & RenderingRequest)
    | { type: "get-bundled-prompt"; id: string }
    | { type: "open-about" }
    | { type: "memory-diagnostic-export" }
    | {
        type: "capture-self";
        out?: string;
        outputPath?: string;
        selector?: string;
        method?: ScreenshotMethod;
      }
    | { type: "open-git-diff"; path?: string }
    | { type: "close-active-tab" }
    | { type: "close-all-diff-tabs" }
    | { type: "assert-selector"; selector?: string; index?: number }
    | { type: "assert-text"; text?: string; selector?: string }
    | { type: "wait-for-selector"; selector?: string; index?: number; timeoutMs?: number }
    | { type: "wait-for-text"; text?: string; selector?: string; timeoutMs?: number }
  );

export function onDevBridgeCommand(
  handler: (payload: DevBridgeCommand) => void,
): Promise<UnlistenFn> {
  return listen<DevBridgeCommand>("pivan-dev-bridge", (event) => handler(event.payload));
}

export function writeSelfScreenshot(
  outputPath: string,
  pngDataUrl: string,
): Promise<Record<string, unknown>> {
  return invoke<Record<string, unknown>>("write_self_screenshot", { outputPath, pngDataUrl });
}

export function captureNativeScreenshot(
  outputPath: string,
  request: { scale: number; rect?: ScreenshotRect },
): Promise<Record<string, unknown>> {
  return invoke("capture_native_snapshot", { outputPath, request });
}

export function reportDevBridgeResult(requestId: string | undefined, result: DevBridgeResult) {
  if (!requestId) return Promise.resolve();
  return invoke<void>("complete_dev_bridge_command", { requestId, result });
}
