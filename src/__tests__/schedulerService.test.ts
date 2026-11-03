import { afterEach, expect, it, vi } from "vitest";
import { getSchedulerObservations } from "../services/scheduler";
import {
  readFrontendSchedulerObservations,
  seedSchedulerSmoke,
} from "../lib/schedulerObservations";
import { projectSchedulerRows, projectSessionMaintenance } from "../shared/schedulerObservations";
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
it.each([undefined, { runId: 4, target: "drive:folder", error: "Curated verification failure" }])(
  "accepts legacy and bounded backup attempt data",
  async (artifactBackup) => {
    const cell = {
      jobId: "artifact-backup",
      workspaceRoot: "/fixture",
      instance: "workspace",
      generation: 1,
      active: true,
      schedule: "5 min",
      current: null,
      latest: { id: 3, startedAt: 1, finishedAt: 2, outcome: "failure", artifactBackup },
    };
    invoke.mockResolvedValue([cell]);
    await expect(getSchedulerObservations()).resolves.toEqual([cell]);
  },
);
it.each([
  { runId: "SECRET", target: "drive:folder", error: null },
  { runId: 1, target: "drive:folder", error: "x".repeat(2049) },
])("rejects malformed backup detail without exposing it", async (artifactBackup) => {
  invoke.mockResolvedValue([
    {
      jobId: "artifact-backup",
      workspaceRoot: "/fixture",
      instance: "workspace",
      generation: 1,
      active: true,
      schedule: "5 min",
      current: null,
      latest: { id: 3, startedAt: 1, finishedAt: 2, outcome: "failure", artifactBackup },
    },
  ]);
  await expect(getSchedulerObservations()).rejects.toThrow("malformed or unavailable");
});
it("denies production fixtures and bounds dev seeding without native calls", () => {
  invoke.mockClear();
  vi.stubEnv("DEV", false);
  const before = readFrontendSchedulerObservations();
  expect(seedSchedulerSmoke("/fixture")).toBe(false);
  expect(readFrontendSchedulerObservations()).toEqual(before);
  vi.stubEnv("DEV", true);
  for (let i = 0; i < 10; i++) expect(seedSchedulerSmoke("/fixture")).toBe(true);
  const cells = readFrontendSchedulerObservations().filter(
    (cell) => cell.workspaceRoot === "/fixture",
  );
  expect(
    cells.map((cell) => [
      cell.jobId,
      cell.instance,
      cell.active,
      cell.latest?.outcome ?? null,
      cell.current !== null,
    ]),
  ).toEqual([
    ["process-cleanup", "[fixture] success", true, "success", false],
    ["network-recovery", "[fixture] failure / inactive", false, "failure", false],
    ["network-recovery", "[fixture] active failure", true, "failure", false],
    ["session-liveness", "[fixture] running", true, "failure", true],
    ["session-receipts", "[fixture] receipt success", true, "success", false],
    ["session-receipts", "[fixture] receipt inactive failure", false, "failure", false],
    ["session-receipts", "[fixture] never run", true, null, false],
  ]);
  const group = projectSessionMaintenance(projectSchedulerRows(cells, "/fixture", false));
  expect(group).toMatchObject({ failureCount: 2, monitoringCount: 3 });
  expect(group.running).toHaveLength(1);
  expect(group.review).toHaveLength(2);
  expect(invoke).not.toHaveBeenCalled();
});
