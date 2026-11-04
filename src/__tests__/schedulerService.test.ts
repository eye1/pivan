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
const storageDetail = {
  stage: "verifying",
  cause: "entry-budget",
  steps: 7,
  coveredSteps: 21,
  sharedInodes: 3,
  unresolvedShared: 2,
};
function storageCell(
  storageUsage: unknown = storageDetail,
  outcome = "incomplete",
  jobId = "storage-usage",
) {
  return {
    jobId,
    workspaceRoot: "/fixture",
    instance: "workspace",
    generation: 1,
    active: true,
    schedule: "5 min",
    current: null,
    latest: { id: 3, startedAt: 1, finishedAt: 2, outcome, storageUsage },
  };
}
it("accepts bounded storage incomplete facts and legacy missing details without deriving success", async () => {
  const cells = [storageCell(), storageCell(undefined, "failure")];
  delete (cells[1].latest as { storageUsage?: unknown }).storageUsage;
  invoke.mockResolvedValue(cells);
  await expect(getSchedulerObservations()).resolves.toEqual(cells);
});
it.each([true, false])(
  "accepts typed best-effort attempt churn=%s without changing legacy facts",
  async (churnObserved) => {
    const cells = [
      storageCell({
        ...storageDetail,
        sampling: "best-effort-v1",
        churnObserved,
        stage: "collecting",
        cause: "coverage-pending",
      }),
    ];
    invoke.mockResolvedValue(cells);
    await expect(getSchedulerObservations()).resolves.toEqual(cells);
  },
);
it.each([
  { ...storageDetail, sampling: "unknown" },
  { ...storageDetail, churnObserved: true },
  { ...storageDetail, sampling: "best-effort-v1", churnObserved: "yes" },
  { ...storageDetail, steps: -1 },
  { ...storageDetail, coveredSteps: NaN },
  { ...storageDetail, sharedInodes: 262_145 },
  { ...storageDetail, unresolvedShared: 4 },
  { ...storageDetail, cause: "secret raw path" },
  { ...storageDetail, stage: "guess" },
  { ...storageDetail, steps: 2_000_001 },
])("rejects malformed storage detail conservatively: %j", async (detail) => {
  invoke.mockResolvedValue([storageCell(detail)]);
  await expect(getSchedulerObservations()).rejects.toThrow("malformed or unavailable");
});
it("does not admit storage incomplete or diagnostic detail for unrelated jobs or a current attempt", async () => {
  for (const cell of [storageCell(storageDetail, "incomplete", "retention"), storageCell(null)]) {
    invoke.mockResolvedValue([cell]);
    await expect(getSchedulerObservations()).rejects.toThrow("malformed or unavailable");
  }
  const current = storageCell();
  invoke.mockResolvedValue([
    { ...current, latest: null, current: { ...current.latest, outcome: null, finishedAt: null } },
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
