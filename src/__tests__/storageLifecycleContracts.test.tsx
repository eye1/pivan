import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import { storageUsageReceived, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { StorageUsageFooter } from "../features/workspace/ui/StorageUsageFooter";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import { getSchedulerObservations } from "../services/scheduler";
import type { StorageUsageSnapshot } from "../services/storageUsage";
import type { JobObservation, StorageRefreshFacts } from "../shared/schedulerObservations";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const root = "/fixture/lifecycle";
const refresh: StorageRefreshFacts = {
  version: 1,
  mode: "maintenance",
  discovered: 6,
  refreshed: 0,
  reused: 3,
  removed: 0,
  pending: 0,
  deferred: 0,
  cacheState: "loaded",
  cacheWriteError: false,
  diagnostics: [],
};
beforeEach(() => {
  invoke.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
function store() {
  const value = createTestStore();
  value.dispatch(workspaceLoaded(makeWorkspaceSummary({ root })));
  return value;
}
function facts(now: number): StorageUsageSnapshot {
  const category = (i: number): StorageUsageSnapshot["categories"][number] => ({
    allocatedBytes: (6 - i) * 1024,
    status: "complete",
    issues: 0,
    observedAt: now - 12 * 3600_000,
    attemptedAt: now,
    retained: false,
    stale: false,
    reasons: [],
    provenance: {
      version: 1,
      oldestAt: now - 12 * 3600_000,
      newestAt: now - 3600_000,
      dueAt: now + 12 * 3600_000,
      roots: 3,
      unknownRoots: 0,
      reusedRoots: 3,
      historicalRoots: 0,
    },
  });
  return {
    workspaceRoot: root,
    generation: 1,
    observedAt: now,
    refreshing: false,
    stale: false,
    durationMs: 3,
    scratchDefinition: "physical-v1",
    error: null,
    refresh,
    categories: [category(0), category(1), category(2), category(3), category(4), category(5)],
  };
}
function publish(value: ReturnType<typeof store>, snapshot: StorageUsageSnapshot) {
  value.dispatch(storageUsageReceived({ root, snapshot, error: null }));
}
it("keeps old within-policy cached measurements honest, sorted and passive without restored captions", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-04T12:00:00Z"));
  const value = store();
  const snapshot = facts(Date.now());
  publish(value, snapshot);
  const before = JSON.stringify(value.getState());
  const view = renderWithProviders(<StorageUsageFooter />, { store: value });
  const main = screen
    .getByText("Main repos", { selector: "dt span" })
    .closest(".storage-usage-row")!;
  expect(main.querySelector(".storage-usage-value")).toHaveAttribute(
    "title",
    "Oldest sample: calculated 12 hours ago",
  );
  expect(view.container.querySelectorAll("dt small")).toHaveLength(0);
  expect(view.container.querySelector(".storage-usage-heading")).toHaveTextContent(/^Storage$/);
  expect(screen.getAllByRole("term")[0]).toHaveTextContent("Main repos");
  expect(JSON.stringify(value.getState())).toBe(before);
  expect(invoke).not.toHaveBeenCalled();
  const degraded = {
    ...snapshot,
    refresh: { ...refresh, cacheWriteError: true, cacheState: "memory-only" },
  };
  act(() => publish(value, degraded));
  expect(main.querySelector("dd")).toHaveAttribute(
    "aria-label",
    expect.stringContaining("Cache write failed; current measurements are memory-only"),
  );
  expect(main.querySelector(".storage-usage-value")).not.toHaveAttribute(
    "title",
    "Calculated just now",
  );
});
it("does not label a future versioned measurement as freshly calculated", () => {
  const value = store();
  const snapshot = facts(Date.now());
  const future = Date.now() + 3600_000;
  snapshot.categories[0] = {
    ...snapshot.categories[0],
    observedAt: future,
    provenance: { ...snapshot.categories[0].provenance!, oldestAt: future, newestAt: future },
  };
  publish(value, snapshot);
  const view = renderWithProviders(<StorageUsageFooter />, { store: value });
  expect(view.container.querySelector(".storage-usage-value")).toHaveAttribute(
    "title",
    "Measurement clock is ahead; refresh due",
  );
  const changed = structuredClone(snapshot);
  changed.categories[0].observedAt = Date.now() - 60_000;
  changed.categories[0].provenance = { ...changed.categories[0].provenance!, clockUncertain: true };
  act(() => publish(value, changed));
  expect(view.container.querySelector(".storage-usage-value")).toHaveAttribute(
    "title",
    "Measurement clock changed; age uncertain",
  );
  const historical = structuredClone(changed);
  historical.categories[0].observedAt = Date.now() - 1_000;
  historical.categories[0].provenance = {
    ...historical.categories[0].provenance!,
    clockUncertain: false,
    historicalRoots: 1,
  };
  act(() => publish(value, historical));
  expect(view.container.querySelector(".storage-usage-value")).toHaveAttribute(
    "title",
    "Historical sample awaiting verification",
  );
  const unknown = structuredClone(historical);
  unknown.categories[0].allocatedBytes = null;
  unknown.categories[0].provenance!.clockUncertain = true;
  act(() => publish(value, unknown));
  const main = screen.getByLabelText("Main repos: Not measured");
  expect(main).not.toHaveAttribute("aria-description");
  expect(main.querySelector(".storage-usage-value")).not.toHaveAttribute("title");
});
function observation(): JobObservation {
  return {
    jobId: "storage-usage",
    workspaceRoot: root,
    instance: "workspace",
    generation: 1,
    active: true,
    schedule: "5 min after completion",
    current: null,
    latest: {
      id: 1,
      startedAt: 100,
      finishedAt: 200,
      outcome: "success",
      storageUsage: {
        sampling: "best-effort-v1",
        churnObserved: false,
        stage: "complete",
        cause: "complete",
        steps: 10_000_000,
        coveredSteps: 10_000_000,
        sharedInodes: 2,
        unresolvedShared: 0,
        refresh: { ...refresh, mode: "bootstrap", refreshed: 3 },
      },
    },
  };
}
it("accepts the coordinated 10M contract but preserves legacy bounds and strict rejection", async () => {
  const good = observation();
  invoke.mockResolvedValue([good]);
  expect(await getSchedulerObservations()).toEqual([good]);
  const variants: unknown[] = [];
  for (const change of [
    { steps: 10_000_001 },
    { sharedInodes: 65_537 },
    { coveredSteps: 32_000_001 },
    { sampling: undefined },
    { refresh: undefined },
  ]) {
    variants.push({
      ...good,
      latest: { ...good.latest!, storageUsage: { ...good.latest!.storageUsage!, ...change } },
    });
  }
  for (const change of [
    { version: 2 },
    { pending: 4097 },
    { deferred: 4097 },
    { cacheState: "invented" },
    { diagnostics: [{ rootId: "../unadmitted", cause: "unsafe-or-unreadable" }] },
  ]) {
    variants.push({
      ...good,
      latest: {
        ...good.latest!,
        storageUsage: { ...good.latest!.storageUsage!, refresh: { ...refresh, ...change } },
      },
    });
  }
  for (const bad of variants) {
    invoke.mockResolvedValue([bad]);
    await expect(getSchedulerObservations()).rejects.toThrow("malformed");
  }
  const legacy = observation();
  legacy.latest!.storageUsage!.steps = 2_000_000;
  delete legacy.latest!.storageUsage!.refresh;
  invoke.mockResolvedValue([legacy]);
  await expect(getSchedulerObservations()).resolves.toEqual([legacy]);
});
it("shows no-due reuse, bounded root issues and persistence degradation without executing a job", async () => {
  const value = store();
  const cell = observation();
  cell.latest!.storageUsage = {
    ...cell.latest!.storageUsage!,
    steps: 25,
    coveredSteps: 0,
    cause: "no-work",
    refresh: {
      ...refresh,
      cacheWriteError: true,
      cacheState: "memory-only",
      deferred: 1,
      diagnostics: [{ rootId: "0:0:abcd", cause: "unsafe-descendant" }],
    },
  };
  invoke.mockResolvedValue([cell]);
  await act(async () => {
    renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store: value });
  });
  const row = screen.getByRole("article", { name: "Storage usage estimates" });
  expect(row).toHaveTextContent("No roots due; reused measurements keep their original ages");
  expect(row).toHaveTextContent("3 reused");
  expect(row).toHaveTextContent("1 lifecycle hints deferred");
  expect(row).toHaveTextContent("0:0:abcd: unsafe-descendant");
  expect(row).toHaveTextContent("Cache write failed; measurements remain memory-only");
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
});
