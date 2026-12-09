import { expect, it, vi } from "vitest";
import { getStorageUsage, type StorageUsageSnapshot } from "../services/storageUsage";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
it("reads only the native snapshot without a path or scheduling request", async () => {
  invoke.mockResolvedValue(null);
  expect(await getStorageUsage()).toBeNull();
  expect(invoke).toHaveBeenCalledExactlyOnceWith("get_storage_usage");
});

it("passes through the native seventh reading without changing the workspace readings", async () => {
  const row = { allocatedBytes: 0, status: "complete", issues: 0 } as const;
  const snapshot = {
    workspaceRoot: "/fixture",
    generation: 1,
    observedAt: 123,
    refreshing: false,
    stale: false,
    durationMs: 1,
    scratchDefinition: "physical-v1",
    categories: [row, row, row, row, row, row, { ...row, allocatedBytes: 8192 }],
    error: null,
  } satisfies StorageUsageSnapshot;
  invoke.mockResolvedValue(snapshot);
  expect(await getStorageUsage()).toBe(snapshot);
});
