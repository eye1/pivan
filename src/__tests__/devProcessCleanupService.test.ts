import { describe, expect, it, vi } from "vitest";
import {
  cleanupStaleDevProcesses,
  type DevProcessCleanupResult,
} from "../services/devProcessCleanup";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

const invokeMock = vi.mocked(invoke);

describe("cleanupStaleDevProcesses", () => {
  it("invokes the Tauri cleanup command with workspaceRoot", async () => {
    const result: DevProcessCleanupResult = {
      disabled: false,
      stoppedGroupCount: 2,
      skippedGroupCount: 1,
      reclaimedRssKb: 4096,
      errors: [],
      summary: "Stopped 2 stale dev process groups.",
    };
    invokeMock.mockResolvedValueOnce(result);

    await expect(cleanupStaleDevProcesses("/workspace/root")).resolves.toBe(result);

    expect(invokeMock).toHaveBeenCalledWith("cleanup_stale_dev_processes", {
      workspaceRoot: "/workspace/root",
    });
  });
});
