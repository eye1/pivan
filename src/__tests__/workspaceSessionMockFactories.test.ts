import { beforeEach, describe, expect, it } from "vitest";
import { createWorkspaceMocks } from "./factories/workspaceMocks";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";
import type { PiSessionTabView } from "../features/session-launch/hooks/usePiSessionShell";

const tab: PiSessionTabView = {
  sessionId: "pi-1",
  cockpitSessionId: 1,
  label: "Task",
  status: "idle",
  isActive: true,
};

describe("workspace mock factory", () => {
  it("rejects every unconfigured operation without an IPC fallback", async () => {
    const { mocks } = createWorkspaceMocks();
    await expect(mocks.readWorkspaceFile("/file")).rejects.toThrow(
      "Unconfigured workspace mock: readWorkspaceFile",
    );
    await expect(mocks.readWorkspaceAssetDataUrl("/asset")).rejects.toThrow(
      "readWorkspaceAssetDataUrl",
    );
    await expect(mocks.readWorkspaceDirectory("/dir")).rejects.toThrow("readWorkspaceDirectory");
    await expect(mocks.writeWorkspaceFile("/file", "text")).rejects.toThrow("writeWorkspaceFile");
    await expect(mocks.openWorkspacePathInDefaultApp("/file")).rejects.toThrow(
      "openWorkspacePathInDefaultApp",
    );
  });

  it("honors typed implementations and keeps functions, results and histories independent", async () => {
    const configuration = {
      readWorkspaceFile: async (path: string) => `disk:${path}`,
      readWorkspaceAssetDataUrl: async () => "data:image/png;base64,abc",
      readWorkspaceDirectory: async () => [],
      writeWorkspaceFile: async () => {},
      openWorkspacePathInDefaultApp: async () => {},
    };
    const a = createWorkspaceMocks(configuration);
    const b = createWorkspaceMocks(configuration);
    expect(a.mocks.readWorkspaceFile).not.toBe(b.mocks.readWorkspaceFile);
    await expect(a.mocks.readWorkspaceFile("/a")).resolves.toBe("disk:/a");
    expect(b.mocks.readWorkspaceFile).not.toHaveBeenCalled();
    expect(await a.mocks.readWorkspaceDirectory("/")).not.toBe(
      await b.mocks.readWorkspaceDirectory("/"),
    );
    await expect(a.mocks.readWorkspaceAssetDataUrl("/a")).resolves.toBe(
      "data:image/png;base64,abc",
    );
    await expect(a.mocks.writeWorkspaceFile("/a", "text")).resolves.toBeUndefined();
    expect(a.mocks.writeWorkspaceFile).toHaveBeenCalledWith("/a", "text");
    await expect(a.mocks.openWorkspacePathInDefaultApp("/a")).resolves.toBeUndefined();
  });

  it("resets histories, queued results/rejections and implementations in place", async () => {
    const factory = createWorkspaceMocks({ readWorkspaceFile: async () => "configured" });
    const read = factory.mocks.readWorkspaceFile;
    read.mockRejectedValueOnce(new Error("read failed"));
    await expect(read("/a")).rejects.toThrow("read failed");
    await expect(read("/a")).resolves.toBe("configured");
    read
      .mockResolvedValue("mutated")
      .mockResolvedValueOnce("queued")
      .mockRejectedValueOnce(new Error("unused"));
    factory.mocks.writeWorkspaceFile.mockResolvedValue(undefined);
    factory.reset();
    expect(factory.mocks.readWorkspaceFile).toBe(read);
    expect(read).not.toHaveBeenCalled();
    await expect(read("/a")).resolves.toBe("configured");
    await expect(read("/a")).resolves.toBe("configured");
    await expect(factory.mocks.writeWorkspaceFile("/a", "text")).rejects.toThrow("Unconfigured");
  });
});

describe("Pi session shell mock factory", () => {
  it("provides inactive defaults and typed asynchronous close", async () => {
    const { value } = createPiSessionShellMock();
    expect(value).toMatchObject({
      tabs: [],
      activePiSessionId: null,
      effectiveActivePiSessionId: null,
      activeTab: null,
      focusCounter: 0,
      canOpenPiSession: true,
    });
    expect(value.openPiSession()).toBeNull();
    expect(value.selectPiSession("pi-1")).toBeUndefined();
    expect(value.renamePiSession("pi-1", "Name")).toBeUndefined();
    expect(value.registerHarnessHost(null)).toBeUndefined();
    await expect(value.closePiSession("pi-1")).resolves.toBeUndefined();
  });

  it("snapshots mutable state without sharing caller objects or another instance", () => {
    const overrides = {
      tabs: [tab],
      activeTab: tab,
      activePiSessionId: "pi-1",
      effectiveActivePiSessionId: null,
      canOpenPiSession: false,
      focusCounter: 3,
    };
    const a = createPiSessionShellMock(overrides);
    const b = createPiSessionShellMock(overrides);
    a.value.tabs[0].label = "changed";
    a.value.tabs.push({ ...tab, sessionId: "pi-2" });
    a.value.openPiSession();
    expect(b.value.tabs).toEqual([tab]);
    expect(overrides.tabs).toEqual([tab]);
    expect(b.value.openPiSession).not.toHaveBeenCalled();
    expect(a.value.canOpenPiSession).toBe(false);
    expect(a.value.effectiveActivePiSessionId).toBeNull();
    a.reset();
    expect(a.value.tabs).toEqual([tab]);
    expect(a.value.activeTab).toEqual(tab);
    expect(a.value.tabs).not.toBe(b.value.tabs);
    expect(a.value.activeTab).not.toBe(b.value.activeTab);
  });

  it("restores state and all action spies without replacing registered references", async () => {
    const factory = createPiSessionShellMock({
      openPiSession: ({ label } = {}) => label ?? "configured",
    });
    const value = factory.value;
    const open = value.openPiSession;
    expect(open({ label: "Task" })).toBe("Task");
    expect(open).toHaveBeenCalledWith({ label: "Task" });
    value.closePiSession.mockRejectedValueOnce(new Error("close failed"));
    await expect(value.closePiSession("pi-1")).rejects.toThrow("close failed");
    open.mockReturnValue("changed").mockReturnValueOnce("queued");
    value.closePiSession.mockRejectedValueOnce(new Error("unused"));
    value.selectPiSession("pi-1");
    value.renamePiSession("pi-1", "Task");
    value.registerHarnessHost(null);
    value.canOpenPiSession = false;
    factory.reset();
    expect(factory.value).toBe(value);
    expect(value.openPiSession).toBe(open);
    for (const spy of [
      open,
      value.closePiSession,
      value.selectPiSession,
      value.renamePiSession,
      value.registerHarnessHost,
    ])
      expect(spy).not.toHaveBeenCalled();
    expect(value.canOpenPiSession).toBe(true);
    expect(open()).toBe("configured");
    await expect(value.closePiSession("pi-1")).resolves.toBeUndefined();
  });
});

// Same lifetime as a module-registered factory: beforeEach must discard unused once queues.
describe("reused factory lifecycle", () => {
  const workspace = createWorkspaceMocks({ readWorkspaceFile: async () => "baseline" });
  const shell = createPiSessionShellMock();
  beforeEach(() => {
    workspace.reset();
    shell.reset();
  });
  it.each([1, 2])("starts clean on test %i", async () => {
    expect(workspace.mocks.readWorkspaceFile).not.toHaveBeenCalled();
    expect(shell.value.openPiSession).not.toHaveBeenCalled();
    expect(shell.value.tabs).toEqual([]);
    await expect(workspace.mocks.readWorkspaceFile("/a")).resolves.toBe("baseline");
    expect(shell.value.openPiSession()).toBeNull();
    workspace.mocks.readWorkspaceFile.mockRejectedValueOnce(new Error("unused"));
    shell.value.openPiSession.mockReturnValueOnce("unused");
    shell.value.tabs.push({ ...tab });
  });
});
