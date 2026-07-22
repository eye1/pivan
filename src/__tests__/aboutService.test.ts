import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getAboutInfo, onShowAbout, type AboutInfo } from "../services/about";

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
  it("invokes get_about_info", async () => {
    const info: AboutInfo = {
      appName: "Pivan",
      packageName: "pivan",
      version: "0.1.23",
      buildMode: "dev",
      commitSha: "abc1234",
      workspaceRoot: "/workspace",
      devInstanceId: "t676",
      devPort: "15123",
      devBridgePort: "18123",
      os: "macos",
      arch: "aarch64",
      pid: 12345,
    };
    invokeMock.mockResolvedValueOnce(info);

    await expect(getAboutInfo()).resolves.toBe(info);

    expect(invokeMock).toHaveBeenCalledWith("get_about_info");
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
