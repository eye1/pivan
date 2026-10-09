import { afterEach, expect, it, vi } from "vitest";
import { getSchedulerObservations } from "../services/scheduler";
import {
  readFrontendSchedulerObservations,
  seedSchedulerSmoke,
} from "../lib/schedulerObservations";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => vi.unstubAllEnvs());
it.each([null, undefined, {}, [{ jobId: "remote-ci", active: true }]])(
  "rejects missing/malformed native collection instead of fabricating health: %j",
  async (result) => {
    invoke.mockResolvedValue(result);
    await expect(getSchedulerObservations()).rejects.toThrow("malformed or unavailable");
    expect(invoke).toHaveBeenLastCalledWith("get_scheduler_observations");
  },
);
it("accepts a fresh empty collection and preserves native transport errors", async () => {
  invoke.mockResolvedValue([]);
  await expect(getSchedulerObservations()).resolves.toEqual([]);
  const error = new Error("unsupported installed command");
  invoke.mockRejectedValue(error);
  await expect(getSchedulerObservations()).rejects.toBe(error);
});
it("denies production fixtures and bounds dev seeding without native calls", () => {
  invoke.mockClear();
  vi.stubEnv("DEV", false);
  const before = readFrontendSchedulerObservations();
  expect(seedSchedulerSmoke("/fixture")).toBe(false);
  expect(readFrontendSchedulerObservations()).toEqual(before);
  vi.stubEnv("DEV", true);
  for (let i = 0; i < 10; i++) expect(seedSchedulerSmoke("/fixture")).toBe(true);
  expect(
    readFrontendSchedulerObservations().filter((cell) => cell.workspaceRoot === "/fixture"),
  ).toHaveLength(4);
  expect(invoke).not.toHaveBeenCalled();
});
