import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  projectSchedulerRows,
  storageExecutionLabel,
  type JobObservation,
  type StorageRefreshFacts,
} from "../shared/schedulerObservations";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import { createTestStore, makeWorkspaceSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const refresh: StorageRefreshFacts = {
  version: 1,
  mode: "maintenance",
  discovered: 20,
  refreshed: 0,
  reused: 3,
  removed: 0,
  pending: 0,
  failed: 0,
  warned: 0,
  deferred: 0,
  diagnostics: [],
  cacheState: "persisted",
  cacheWriteError: false,
};
function observation(
  outcome: NonNullable<JobObservation["latest"]>["outcome"] = "success",
  overrides: Partial<StorageRefreshFacts> = {},
): JobObservation {
  return {
    jobId: "storage-usage",
    workspaceRoot: "/storage-fixture",
    instance: "workspace",
    generation: 1,
    active: true,
    schedule: "fixture",
    current: null,
    latest: {
      id: 2,
      startedAt: 1000,
      finishedAt: 2224,
      outcome,
      storageUsage: {
        sampling: "best-effort-v1",
        stage: "complete",
        cause: "no-work",
        steps: 0,
        coveredSteps: 0,
        sharedInodes: 0,
        unresolvedShared: 0,
        refresh: { ...refresh, ...overrides },
      },
    },
  };
}
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  invoke.mockReset();
});
it.each([
  ["success", {}, "Success"],
  ["incomplete", { pending: 2 }, "Success"],
  ["incomplete", { failed: 1 }, "Success"],
  ["incomplete", { failed: 1, warned: 1 }, "Completed with warnings"],
  [
    "success",
    { cacheState: "memory-only", cacheWriteError: true, cacheError: "cache-write" },
    "Completed with warnings",
  ],
  ["success", { cacheState: "cache-unavailable" }, "Completed with warnings"],
  ["failure", {}, "Failure"],
  ["cancelled", {}, "Cancelled"],
  ["unavailable", {}, "Unavailable"],
] as const)(
  "projects storage %s independently of coverage/persistence %j",
  (outcome, overrides, expected) => {
    const value = observation(outcome, overrides as Partial<StorageRefreshFacts>);
    expect(
      projectSchedulerRows([value], "/storage-fixture", true).find(
        (row) => row.id === "storage-usage",
      )!.state,
    ).toBe(expected);
    expect(value.latest!.outcome).toBe(outcome);
  },
);
it.each([
  [{}, "Success"],
  [{ cacheState: "memory-only", cacheWriteError: true }, "Completed with warnings"],
] as const)(
  "renders successful storage %j consistently in both locations",
  async (overrides, label) => {
    invoke.mockResolvedValue([observation("success", overrides)]);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/storage-fixture" })));
    renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store });
    const row = await screen.findByRole("article", { name: "Storage usage estimates" });
    expect(row.querySelector(".scheduler-job-heading > strong")).toHaveTextContent(label);
    expect(row.querySelector(".scheduler-result")).toHaveTextContent(label);
    if ("cacheWriteError" in overrides)
      expect(within(row).getByText("Sizes were not saved to disk.")).toBeVisible();
  },
);
it("keeps legacy/contradictory facts conservative, and current/inactive/collection status independent", () => {
  const value = observation("incomplete");
  const detail = value.latest!.storageUsage!;
  delete detail.refresh;
  expect(storageExecutionLabel(value.latest!)).toBeNull();
  detail.refresh = refresh;
  delete detail.sampling;
  expect(storageExecutionLabel(value.latest!)).toBeNull();
  detail.sampling = "best-effort-v1";
  detail.cause = "io-error";
  expect(storageExecutionLabel(value.latest!)).toBeNull();
  value.current = { id: 3, startedAt: 3000, finishedAt: null, outcome: null };
  const row = () =>
    projectSchedulerRows([value], "/storage-fixture", true).find((r) => r.id === "storage-usage")!;
  expect(row().state).toBe("Running");
  value.active = false;
  expect(row().state).toBe("Inactive");
  expect(
    projectSchedulerRows([value], "/storage-fixture", false).find((r) => r.id === "storage-usage")!
      .state,
  ).toBe("Unavailable");
});
it("shows warnings without technical counters, keeps disclosure across polling and preserves duration and passive reads", async () => {
  vi.useFakeTimers();
  const value = observation("incomplete", {
    refreshed: 1,
    reused: 2,
    pending: 1,
    failed: 12,
    warned: 12,
    warningCause: "resource-bound",
    cacheState: "memory-only",
    cacheWriteError: true,
    cacheError: "cache-payload-bound",
    diagnostics: [
      { rootId: "0:0:abcd", cause: "resource-bound", stage: "walk", resourceLimit: "directories" },
    ],
  });
  value.latest!.storageUsage!.stage = "collecting";
  value.latest!.storageUsage!.cause = "entry-budget";
  value.latest!.storageUsage!.unresolvedShared = 1;
  value.latest!.storageUsage!.sharedInodes = 1;
  invoke.mockResolvedValue([value]);
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/storage-fixture" })));
  const view = renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store });
  await act(async () => {
    await Promise.resolve();
  });
  const row = screen.getByRole("article", { name: "Storage usage estimates" });
  expect(row.querySelector(".scheduler-job-heading > strong")).toHaveTextContent(
    "Completed with warnings",
  );
  expect(row).toHaveTextContent("executed in 1s 224ms");
  expect(within(row).getByText(/12 folders can’t be measured: too large/)).toBeVisible();
  expect(within(row).getByText("1 folder waits for the next run.")).toBeVisible();
  expect(within(row).getByText("Sizes were not saved to disk.")).toBeVisible();
  expect(within(row).getByText(/Raw outcome:/)).not.toBeVisible();
  const disclosure = within(row).getByRole("button", { name: "Storage diagnostics" });
  expect(disclosure).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  expect(within(row).getByText(/Raw outcome:/)).toBeVisible();
  expect(row).toHaveTextContent("stage walk; limit directories");
  expect(row).toHaveTextContent("1 unresolved");
  invoke.mockResolvedValue([
    observation("incomplete", {
      failed: 2,
      warned: 2,
      warningCause: "shared-identities-full",
      capacity: {
        folders: { used: 20, limit: 4_096 },
        directories: { used: 372_778, limit: 1_048_576 },
        sharedFiles: { used: 262_144, limit: 262_144 },
        sharedEntries: { used: 274_938, limit: 524_288 },
      },
    }),
  ]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  expect(within(row).getByText(/workspace-wide limit for shared files was reached/)).toBeVisible();
  expect(within(row).queryByText(/too large for the scan/)).not.toBeInTheDocument();
  const capacity = within(row).getByText(/Capacity:/);
  expect(capacity).toBeVisible();
  expect(capacity).toHaveTextContent("Shared files 262,144 / 262,144");
  fireEvent.click(disclosure);
  expect(capacity).not.toBeVisible();
  expect(value.latest!.outcome).toBe("incomplete");
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
  view.unmount();
});
