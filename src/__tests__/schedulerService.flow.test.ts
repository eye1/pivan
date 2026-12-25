import { afterEach, expect, it, vi } from "vitest";
import { getSchedulerObservations } from "../services/scheduler";
import {
  readFrontendSchedulerObservations,
  seedSchedulerSmoke,
} from "../lib/schedulerObservations";
import { projectSchedulerRows } from "../shared/schedulerObservations";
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
it("preserves ordinary native attempts without backup-specific decoding", async () => {
  const cell = {
    jobId: "retention",
    workspaceRoot: "/fixture",
    instance: "workspace",
    generation: 1,
    active: true,
    schedule: "hourly",
    current: null,
    latest: { id: 3, startedAt: 1, finishedAt: 2, outcome: "failure" },
  };
  invoke.mockResolvedValue([cell]);
  await expect(getSchedulerObservations()).resolves.toEqual([cell]);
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
const refreshFacts = {
  version: 1,
  mode: "maintenance",
  discovered: 3,
  refreshed: 1,
  reused: 2,
  removed: 0,
  pending: 1,
  failed: 1,
  warned: 1,
  warningCause: "resource-bound",
  deferred: 0,
  diagnostics: [
    { rootId: "0:0:abcd", cause: "resource-bound", stage: "walk", resourceLimit: "directories" },
  ],
  cacheState: "memory-only",
  cacheWriteError: true,
  cacheError: "cache-payload-bound",
};
const capacity = {
  folders: { used: 3, limit: 4_096 },
  directories: { used: 700_000, limit: 1_048_576 },
  sharedFiles: { used: 262_144, limit: 262_144 },
  sharedEntries: { used: 400_000, limit: 524_288 },
};
it("accepts additive bounded storage diagnostics without changing the raw outcome", async () => {
  const value = storageCell({
    ...storageDetail,
    sampling: "best-effort-v1",
    sharedInodes: 262_144,
    refresh: { ...refreshFacts, capacity, warningCause: "shared-identities-full" },
  });
  invoke.mockResolvedValue([value]);
  expect(await getSchedulerObservations()).toEqual([value]);
});
it.each([
  { cacheError: "raw/path" },
  { cacheError: "cache-write", cacheWriteError: false },
  { diagnostics: [{ rootId: "0:0:abcd", cause: "resource-bound", stage: "unknown" }] },
  { diagnostics: [{ rootId: "0:0:abcd", cause: "resource-bound", resourceLimit: "secret" }] },
  { discovered: -1 },
  { pending: 4097 },
  { pending: 3 },
  { warned: 2 },
  { warningCause: "raw/path" },
  { version: 2 },
  { capacity: { ...capacity, sharedFiles: { used: 262_145, limit: 262_144 } } },
  { capacity: { ...capacity, sharedEntries: { used: 0, limit: 0 } } },
  { capacity: { ...capacity, directories: undefined } },
])("rejects malformed additive refresh facts: %j", async (override) => {
  invoke.mockResolvedValue([
    storageCell({
      ...storageDetail,
      sampling: "best-effort-v1",
      refresh: { ...refreshFacts, ...override },
    }),
  ]);
  await expect(getSchedulerObservations()).rejects.toThrow("malformed or unavailable");
});
it("keeps distinct maintenance, bootstrap and legacy step admission bounds", async () => {
  invoke.mockResolvedValue([
    storageCell({
      ...storageDetail,
      sampling: "best-effort-v1",
      steps: 500_001,
      refresh: refreshFacts,
    }),
  ]);
  await expect(getSchedulerObservations()).rejects.toThrow("malformed or unavailable");
  const bootstrap = storageCell({
    ...storageDetail,
    sampling: "best-effort-v1",
    steps: 10_000_000,
    refresh: { ...refreshFacts, mode: "bootstrap" },
  });
  invoke.mockResolvedValue([bootstrap]);
  expect(await getSchedulerObservations()).toEqual([bootstrap]);
});
it("bounds storage presentation fixtures, labels synthetic provenance and never seeds production or invokes a job", () => {
  invoke.mockClear();
  vi.stubEnv("DEV", true);
  for (const scenario of [
    "reuse",
    "partial",
    "warning",
    "capacity",
    "failure",
    "memory-only",
  ] as const) {
    expect(seedSchedulerSmoke("/storage-fixture", scenario)).toBe(true);
    const fixtures = readFrontendSchedulerObservations().filter(
      (cell) => cell.jobId === "storage-usage",
    );
    expect(fixtures).toHaveLength(1);
    expect(fixtures[0].instance).toContain("[fixture]");
    expect(fixtures[0].latest!.storageUsage!.refresh!.cacheWriteError).toBe(
      scenario === "memory-only",
    );
    expect(fixtures[0].latest!.outcome).toBe(
      scenario === "failure"
        ? "failure"
        : scenario === "partial" || scenario === "warning" || scenario === "capacity"
          ? "incomplete"
          : "success",
    );
  }
  vi.stubEnv("DEV", false);
  expect(seedSchedulerSmoke("/storage-fixture", "reuse")).toBe(false);
  expect(
    readFrontendSchedulerObservations().filter((cell) => cell.jobId === "storage-usage"),
  ).toHaveLength(0);
  vi.stubEnv("DEV", true);
  seedSchedulerSmoke("/storage-fixture", "clear");
  expect(
    readFrontendSchedulerObservations().filter((cell) => cell.jobId === "storage-usage"),
  ).toHaveLength(0);
  expect(invoke).not.toHaveBeenCalled();
});
it("seeds one labeled cleanup fixture only in development and clears it without a job", () => {
  invoke.mockClear();
  const fixtures = () =>
    readFrontendSchedulerObservations().filter((cell) => cell.jobId === "retention");
  vi.stubEnv("DEV", false);
  expect(seedSchedulerSmoke("/cleanup-fixture", undefined, "failure")).toBe(false);
  expect(fixtures()).toEqual([]);
  vi.stubEnv("DEV", true);
  for (let i = 0; i < 2; i++)
    expect(seedSchedulerSmoke("/cleanup-fixture", undefined, "failure")).toBe(true);
  expect(fixtures()).toHaveLength(1);
  expect(fixtures()[0].instance).toContain("[fixture]");
  expect(fixtures()[0].latest?.retentionFailure?.failedCount).toBe(1);
  seedSchedulerSmoke("/cleanup-fixture", undefined, "clear");
  expect(fixtures()).toEqual([]);
  expect(invoke).not.toHaveBeenCalled();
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
    ["process-cleanup", "[fixture] failure / inactive", false, "failure", false],
    ["process-cleanup", "[fixture] active failure", true, "failure", false],
    ["session-liveness", "[fixture] running", true, "failure", true],
    ["session-liveness", "[fixture] quiet success", true, "success", false],
    ["session-liveness", "[fixture] quiet inactive failure", false, "failure", false],
    ["session-liveness", "[fixture] never run", true, null, false],
  ]);
  const quietTurn = projectSchedulerRows(cells, "/fixture", false).find(
    ({ id }) => id === "session-liveness",
  );
  expect(quietTurn?.activeCount).toBe(3);
  expect(quietTurn?.running.map(({ instance }) => instance)).toEqual(["[fixture] running"]);
  expect(quietTurn?.instances.filter(({ latest }) => latest?.outcome === "failure")).toHaveLength(
    2,
  );
  expect(invoke).not.toHaveBeenCalled();
});
