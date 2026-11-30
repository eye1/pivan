import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDevBridge } from "../hooks/useDevBridge";
import type { DevBridgeCommand } from "../services/devBridgeEvents";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";

const bridge = vi.hoisted(() => ({
  handler: null as ((command: DevBridgeCommand) => void) | null,
  report: vi.fn(),
}));
const native = vi.hoisted(() => ({
  position: { x: 10, y: 20 },
  size: { width: 800, height: 600 },
  setSize: vi.fn(),
  setPosition: vi.fn(),
}));

vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async (handler) => {
    bridge.handler = handler;
    return vi.fn();
  }),
  reportDevBridgeResult: bridge.report,
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    outerPosition: async () => ({ ...native.position }),
    outerSize: async () => ({ ...native.size }),
    setSize: native.setSize,
    setPosition: native.setPosition,
  }),
  PhysicalSize: class {
    constructor(
      public width: number,
      public height: number,
    ) {}
  },
  PhysicalPosition: class {
    constructor(
      public x: number,
      public y: number,
    ) {}
  },
}));

function BridgeOwner() {
  useDevBridge();
  return <div className="app-shell">shell</div>;
}

function BridgeWithoutShell() {
  useDevBridge();
  return <main>no shell</main>;
}

function setInnerWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
}

let rectSpy: ReturnType<typeof vi.spyOn> | null = null;

function stubShellWidth(width: number) {
  rectSpy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
    this: HTMLElement,
  ) {
    const isShell = this.classList.contains("app-shell");
    return { width: isShell ? width : 0 } as DOMRect;
  });
}

function setDevicePixelRatio(ratio: number) {
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: ratio });
}

async function runCommand(command: DevBridgeCommand) {
  act(() => bridge.handler!(command));
  await waitFor(() => expect(bridge.report).toHaveBeenCalled());
  const [, result] = bridge.report.mock.calls.at(-1)!;
  return result as Record<string, unknown>;
}

afterEach(() => {
  rectSpy?.mockRestore();
  rectSpy = null;
});

beforeEach(() => {
  vi.clearAllMocks();
  bridge.handler = null;
  native.position = { x: 10, y: 20 };
  native.size = { width: 800, height: 600 };
  native.setSize.mockImplementation(async (size: { width: number; height: number }) => {
    native.size = { width: size.width, height: size.height };
  });
  native.setPosition.mockResolvedValue(undefined);
  setDevicePixelRatio(2);
});

describe("dev-bridge window bounds layout report", () => {
  it("reports labeled CSS viewport and layout widths while keeping native bounds unchanged", async () => {
    stubShellWidth(1080);
    setInnerWidth(800);
    renderWithProviders(<BridgeOwner />, { store: createTestStore() });
    await waitFor(() => expect(bridge.handler).not.toBeNull());

    const result = await runCommand({ type: "get-window-bounds", requestId: "get-1" });

    expect(result).toEqual({
      ok: true,
      bounds: { x: 10, y: 20, width: 800, height: 600 },
      layout: {
        unit: "css-px",
        viewportWidth: 800,
        layoutWidth: 1080,
        devicePixelRatio: 2,
      },
    });
  });

  it("measures layout after a set-window-bounds resize and keeps viewport and layout distinct", async () => {
    stubShellWidth(1080);
    setInnerWidth(540);
    renderWithProviders(<BridgeOwner />, { store: createTestStore() });
    await waitFor(() => expect(bridge.handler).not.toBeNull());

    const result = await runCommand({
      type: "set-window-bounds",
      width: 1100,
      height: 1000,
      requestId: "set-1",
    });

    expect(native.setSize).toHaveBeenCalledOnce();
    expect(result.bounds).toEqual({ x: 10, y: 20, width: 1100, height: 1000 });
    expect(result.layout).toMatchObject({
      unit: "css-px",
      viewportWidth: 540,
      layoutWidth: 1080,
    });
  });

  it("reports a null layout width when the app shell is not mounted", async () => {
    setInnerWidth(1280);
    renderWithProviders(<BridgeWithoutShell />, { store: createTestStore() });
    await waitFor(() => expect(bridge.handler).not.toBeNull());

    const result = await runCommand({ type: "get-window-bounds", requestId: "get-2" });

    expect(result.layout).toMatchObject({ viewportWidth: 1280, layoutWidth: null });
  });
});
