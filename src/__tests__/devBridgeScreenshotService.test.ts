import { invoke } from "@tauri-apps/api/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { captureNativeScreenshot, writeSelfScreenshot } from "../services/devBridgeEvents";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("dev bridge screenshot transport", () => {
  beforeEach(() => vi.clearAllMocks());

  it("preserves command, argument names, values and result identity", async () => {
    const result = { outputPath: "/task/tmp/a screenshot.png", bytes: 123, ok: true };
    vi.mocked(invoke).mockResolvedValueOnce(result);
    expect(await writeSelfScreenshot(result.outputPath, "data:image/png;base64,AAAA")).toBe(result);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("write_self_screenshot", {
      outputPath: result.outputPath,
      pngDataUrl: "data:image/png;base64,AAAA",
    });
  });

  it("invokes only the named native snapshot command with a scaled rect", async () => {
    const result = {
      outputPath: "/task/out.png",
      captureMethod: "native-webkit",
      width: 20,
      height: 30,
    };
    const request = { scale: 1, rect: { x: 1, y: 2, width: 20, height: 30 } };
    vi.mocked(invoke).mockResolvedValueOnce(result);
    expect(await captureNativeScreenshot(result.outputPath, request)).toBe(result);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("capture_native_snapshot", {
      outputPath: result.outputPath,
      request,
    });
  });

  it("propagates the original transport rejection without retry or translation", async () => {
    const error = new Error("write denied");
    vi.mocked(invoke).mockRejectedValueOnce(error);
    await expect(writeSelfScreenshot("/task/tmp/out.png", "png")).rejects.toBe(error);
    expect(invoke).toHaveBeenCalledTimes(1);
  });
});
