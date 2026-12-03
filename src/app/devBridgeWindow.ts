import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { fail } from "./devBridgeFailure";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { captureScreenshot } from "../lib/captureSelfScreenshot";
import { closeWindowWithoutConfirmation, devRequestQuit } from "../services/quitConfirmation";

async function getWindowBounds() {
  const appWindow = getCurrentWindow();
  const [position, size] = await Promise.all([appWindow.outerPosition(), appWindow.outerSize()]);
  return {
    x: position.x,
    y: position.y,
    width: size.width,
    height: size.height,
  };
}

function measureLayout() {
  const shell = document.querySelector<HTMLElement>(".app-shell");
  return {
    unit: "css-px" as const,
    viewportWidth: window.innerWidth,
    layoutWidth: shell ? shell.getBoundingClientRect().width : null,
    devicePixelRatio: window.devicePixelRatio,
  };
}

async function windowBoundsResult() {
  return { ok: true as const, bounds: await getWindowBounds(), layout: measureLayout() };
}

async function setWindowBounds(command: Extract<DevBridgeCommand, { type: "set-window-bounds" }>) {
  const appWindow = getCurrentWindow();
  if (typeof command.width === "number" && typeof command.height === "number") {
    await appWindow.setSize(new PhysicalSize(command.width, command.height));
  }
  if (typeof command.x === "number" && typeof command.y === "number") {
    await appWindow.setPosition(new PhysicalPosition(command.x, command.y));
  }
  await new Promise((resolve) => window.setTimeout(resolve, 250));
}

export async function handleDevBridgeWindow(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "get-window-bounds"
        | "set-window-bounds"
        | "request-quit"
        | "close-window"
        | "capture-self";
    }
  >,
): Promise<DevBridgeResult> {
  switch (command.type) {
    case "get-window-bounds":
      return windowBoundsResult();
    case "set-window-bounds":
      await setWindowBounds(command);
      return windowBoundsResult();
    case "request-quit": {
      const source = command.source ?? "menu";
      if (source !== "menu" && source !== "dock" && source !== "close-button") {
        throw new Error("Quit source must be menu, dock or close-button");
      }
      await devRequestQuit(source);
      return { ok: true };
    }
    case "close-window":
      window.setTimeout(() => {
        void closeWindowWithoutConfirmation();
      }, 50);
      return { ok: true };
    case "capture-self": {
      const outputPath = command.out ?? command.outputPath;
      if (!outputPath) {
        return fail("capture-self requires out/outputPath");
      }
      const result = await captureScreenshot(outputPath, command.selector, {
        method: command.method,
        defaultMethod: "self-dom",
      });
      return { ok: true, ...result };
    }
  }
}
