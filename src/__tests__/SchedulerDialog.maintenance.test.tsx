import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { observeJob, readFrontendSchedulerObservations } from "../lib/schedulerObservations";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => vi.useRealTimers());

it("keeps background observations unchanged and storage disclosure open during refresh", async () => {
  vi.useFakeTimers();
  let resolve!: (value: unknown[]) => void;
  invoke
    .mockReset()
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValue([]);
  const root = "/scheduler-observation-fixture";
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root })));
  const renderDialog = () => renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store });
  const refresh = async () => act(async () => vi.advanceTimersByTimeAsync(2000));
  const view = renderDialog();
  expect(screen.getByText("Loading native collection…")).toBeInTheDocument();
  await act(async () => resolve([]));
  const memory = observeJob("memory", null, "app");
  const queue = observeJob("task-reconcile", root);
  try {
    const disclosure = screen.getByRole("button", { name: "Storage diagnostics" });
    fireEvent.click(disclosure);
    memory.finish(memory.start(), "success");
    queue.finish(queue.start(), "failure");
    queue.start();
    const beforeRefresh = readFrontendSchedulerObservations();
    expect(beforeRefresh).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          jobId: "memory",
          latest: expect.objectContaining({ outcome: "success" }),
        }),
        expect.objectContaining({
          jobId: "task-reconcile",
          current: expect.any(Object),
          latest: expect.objectContaining({ outcome: "failure" }),
        }),
      ]),
    );
    await refresh();
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(readFrontendSchedulerObservations()).toEqual(beforeRefresh);
    invoke.mockRejectedValue(new Error("native unavailable"));
    await refresh();
    expect(screen.getByText(/Native collection unavailable/)).toBeInTheDocument();
    view.unmount();
    const reopened = renderDialog();
    await act(async () => Promise.resolve());
    expect(readFrontendSchedulerObservations()).toEqual(beforeRefresh);
    expect(screen.getByRole("button", { name: "Storage diagnostics" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    reopened.unmount();
    const reads = invoke.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(20_000));
    expect(invoke).toHaveBeenCalledTimes(reads);
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  } finally {
    view.unmount();
    memory.dispose();
    queue.dispose();
  }
});
