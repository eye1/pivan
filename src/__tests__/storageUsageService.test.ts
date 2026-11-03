import { expect, it, vi } from "vitest";
import { getStorageUsage } from "../services/storageUsage";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
it("reads only the native snapshot without a path or scheduling request", async () => {
  invoke.mockResolvedValue(null);
  expect(await getStorageUsage()).toBeNull();
  expect(invoke).toHaveBeenCalledExactlyOnceWith("get_storage_usage");
});
