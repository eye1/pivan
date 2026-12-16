import { afterEach, describe, expect, it, vi } from "vitest";
import { mockInvoke, mockListen, resetTauriMocks } from "./__mocks__/tauri";
import { createVirtualPathEslint } from "./virtualEslint";

const mockEmit = vi.fn(async () => {});
vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen, emit: mockEmit }));

afterEach(() => {
  resetTauriMocks();
  mockEmit.mockClear();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("native transport seam with demo off", () => {
  it("passes exact arguments to Tauri and reports no demo transport", async () => {
    const seam = await import("../services/nativeTransport");
    mockInvoke.mockImplementationOnce(async () => "result");
    await expect(seam.invoke("scan_current_workspace", { a: 1 })).resolves.toBe("result");
    expect(mockInvoke).toHaveBeenCalledWith("scan_current_workspace", { a: 1 });

    const handler = () => {};
    await seam.listen("pi-rpc:response", handler);
    expect(mockListen).toHaveBeenCalledWith("pi-rpc:response", handler);

    await seam.emit("native-edit-menu-state", { selectAll: true });
    expect(mockEmit).toHaveBeenCalledWith("native-edit-menu-state", { selectAll: true });
    expect(seam.activeDemoTransport()).toBeNull();
  });

  it("ignores the demo signal outside an explicit value of 1", async () => {
    vi.stubEnv("VITE_PIVAN_DEMO", "true");
    const seam = await import("../services/nativeTransport");
    expect(seam.activeDemoTransport()).toBeNull();
  });
});

describe("native transport lint guard", () => {
  const eslint = createVirtualPathEslint();
  async function violations(code: string, filePath: string) {
    const [result] = await eslint.lintText(code, { filePath });
    expect(result.messages.filter((message) => message.fatal)).toEqual([]);
    return result.messages.filter(
      (message) => message.ruleId === "native-transport/only-through-seam",
    ).length;
  }

  it.each([
    ["import { invoke } from '@tauri-apps/api/core';", 1],
    ["import { listen } from '@tauri-apps/api/event';", 1],
    ["export { emit } from '@tauri-apps/api/event';", 1],
    ["export * from '@tauri-apps/api/core';", 1],
    ["const core = import('@tauri-apps/api/core');", 1],
    ["import { getCurrentWindow } from '@tauri-apps/api/window';", 0],
    ["import { invoke } from './nativeTransport';", 0],
  ])("services: %s", async (code, expected) => {
    expect(await violations(code, "src/services/probe.ts")).toBe(expected);
  });

  it("applies to features and exempts only the seam itself", async () => {
    const direct = "import { invoke } from '@tauri-apps/api/core';";
    expect(await violations(direct, "src/features/kanban/adapters/probe.ts")).toBe(1);
    expect(await violations(direct, "src/services/nativeTransport.ts")).toBe(0);
  });
});
