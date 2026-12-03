import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  getAboutInfo,
  getWebInspectorStatus,
  setWebInspectorEnabled,
  onShowAbout,
  type AboutInfo,
} from "../services/about";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);
const listenMock = vi.mocked(listen);

afterEach(() => {
  vi.clearAllMocks();
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
});

describe("about service", () => {
  it("reads native inspection state and forwards explicit enable/disable", async () => {
    const status = { available: true, enabled: false, reason: null };
    invokeMock.mockResolvedValue(status);
    await expect(getWebInspectorStatus()).resolves.toBe(status);
    expect(invokeMock).toHaveBeenLastCalledWith("get_web_inspector_status");
    for (const enabled of [true, true, false, false]) {
      await expect(setWebInspectorEnabled(enabled)).resolves.toBe(status);
      expect(invokeMock).toHaveBeenLastCalledWith("set_web_inspector_enabled", { enabled });
    }
    invokeMock.mockRejectedValueOnce(new Error("native unavailable"));
    await expect(setWebInspectorEnabled(true)).rejects.toThrow("native unavailable");
  });

  it("invokes get_about_info", async () => {
    const info: AboutInfo = {
      appName: "Pivan",
      packageName: "pivan",
      version: "0.1.23",
      buildMode: "dev",
      commitSha: "abc1234",
      uiReloadCount: 2,
      processUptimeMs: 312999,
      workspaceRoot: "/workspace",
      devInstanceId: "t0676",
      devPort: "15123",
      devBridgePort: "18123",
      os: "macos",
      arch: "aarch64",
      pid: 12345,
      piRuntime: {
        activeSource: "bundled",
        overrideSource: null,
        bundledPackage: "@earendil-works/pi-coding-agent",
        bundledExpectedVersion: "0.81.1",
        bundled: {
          status: "available",
          path: "/app/Resources/bundled-pi-cli/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js",
          version: "0.81.1",
          reason: null,
        },
        system: { status: "available", path: "/usr/local/bin/pi", version: "0.81.1", reason: null },
        node: {
          status: "available",
          path: "/usr/local/bin/node",
          version: "v22.0.0",
          reason: null,
        },
        npmRole: "npm is not required at runtime",
      },
    };
    invokeMock.mockResolvedValueOnce(info);

    await expect(getAboutInfo()).resolves.toBe(info);

    expect(invokeMock).toHaveBeenCalledWith("get_about_info");
    expect(invokeMock).toHaveBeenCalledOnce();
    invokeMock.mockRejectedValueOnce(new Error("About unavailable"));
    await expect(getAboutInfo()).rejects.toThrow("About unavailable");
  });

  it("returns a no-op unlisten function outside Tauri", async () => {
    const handler = vi.fn();

    const unlisten = await onShowAbout(handler);
    unlisten();

    expect(listenMock).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it("forwards Tauri show-about events to the handler", async () => {
    Reflect.set(window, "__TAURI_INTERNALS__", {});
    const unlisten = vi.fn();
    listenMock.mockImplementationOnce((_event, _cb) => Promise.resolve(unlisten));
    const handler = vi.fn();

    const returnedUnlisten = await onShowAbout(handler);
    const eventHandler = listenMock.mock.calls[0][1] as () => void;
    eventHandler();
    returnedUnlisten();

    expect(listenMock).toHaveBeenCalledWith("show-about", expect.any(Function));
    expect(handler).toHaveBeenCalledOnce();
    expect(unlisten).toHaveBeenCalledOnce();
  });
});
