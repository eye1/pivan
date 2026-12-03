import { act, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDevBridge } from "../hooks/useDevBridge";
import type { DevBridgeCommand } from "../services/devBridgeEvents";
import { renderWithProviders } from "./test-utils";

const bridge = vi.hoisted(() => ({
  handler: null as null | ((command: DevBridgeCommand) => void),
  report: vi.fn(),
  request: vi.fn(async () => {}),
  close: vi.fn(async () => {}),
}));
vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async (handler) => {
    bridge.handler = handler;
    return vi.fn();
  }),
  reportDevBridgeResult: bridge.report,
}));
vi.mock("../services/quitConfirmation", () => ({
  devRequestQuit: bridge.request,
  closeWindowWithoutConfirmation: bridge.close,
}));

function Owner() {
  useDevBridge();
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
  bridge.handler = null;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("quit bridge", () => {
  it.each([undefined, "menu", "dock", "close-button"] as const)(
    "routes %s to the native user-quit owner",
    async (source) => {
      renderWithProviders(<Owner />);
      await waitFor(() => expect(bridge.handler).not.toBeNull());
      act(() => bridge.handler?.({ type: "request-quit", requestId: "quit", source }));
      await waitFor(() => expect(bridge.report).toHaveBeenCalledWith("quit", { ok: true }));
      expect(bridge.request).toHaveBeenCalledWith(source ?? "menu");
      expect(bridge.close).not.toHaveBeenCalled();
    },
  );

  it("acknowledges close-window before using the all-build programmatic bypass", async () => {
    renderWithProviders(<Owner />);
    await waitFor(() => expect(bridge.handler).not.toBeNull());
    vi.useFakeTimers();
    await act(async () => {
      bridge.handler?.({ type: "close-window", requestId: "close" });
    });
    expect(bridge.report).toHaveBeenCalledWith("close", { ok: true });
    expect(bridge.close).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    expect(bridge.close).toHaveBeenCalledOnce();
    expect(bridge.request).not.toHaveBeenCalled();
  });
});
