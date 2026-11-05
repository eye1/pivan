import { afterEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { observeJob } from "../lib/schedulerObservations";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => vi.useRealTimers());
it("distinguishes loading/empty, labels, cancellation and unavailable review while omitting routine history without effects", async () => {
  vi.useFakeTimers();
  let resolve!: (value: unknown[]) => void;
  invoke
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    )
    .mockResolvedValue([]);
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/attention-fixture" })));
  const view = renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store });
  expect(screen.getByText("Observations loading…")).toBeInTheDocument();
  expect(screen.queryByText("No recorded status-check failures")).not.toBeInTheDocument();
  await act(async () => resolve([]));
  expect(screen.getByText("No status-check observations recorded")).toBeInTheDocument();
  const rpc = "long-rpc-session-identity-123456789";
  const cancelledRpc = "cancelled-session";
  const cancelled = observeJob("session-liveness", "/attention-fixture", cancelledRpc);
  const never = observeJob("session-liveness", "/attention-fixture", rpc);
  const unavailable = observeJob(
    "session-liveness",
    "/attention-fixture",
    "retired-long-session-987654321",
  );
  const history = observeJob("session-liveness", "/attention-fixture", "routine-history-owner");
  try {
    cancelled.finish(cancelled.start(), "cancelled");
    never.start();
    unavailable.finish(unavailable.start(), "unavailable");
    unavailable.active(false);
    history.finish(history.start(), "cancelled");
    history.active(false);
    store.dispatch(
      piRpcSessionRegistered({ cockpitSessionId: 42, rpcSessionId: rpc, label: "T1430 review" }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    const group = within(screen.getByRole("article", { name: "Quiet-turn status checks" }));
    expect(group.getByText("1 status check running")).toBeInTheDocument();
    expect(group.getByText("No recorded status-check failures")).toBeInTheDocument();
    expect(group.getByText(/1 unavailable results/)).toBeInTheDocument();
    expect(group.getByText(/Evidence unavailable/)).toBeInTheDocument();
    expect(group.getByText(/Session context unavailable · retire…654321/)).toBeInTheDocument();
    expect(group.queryByText("routine-history-owner")).not.toBeInTheDocument();
    fireEvent.click(group.getByRole("button", { name: "Quiet-turn status checks" }));
    expect(group.getAllByText(/T1430 review · session 42/)).toHaveLength(1);
    fireEvent.click(
      group.getByRole("button", {
        name: "Details: Session context unavailable · cancel…ession — Quiet-turn status checks",
      }),
    );
    expect(group.getByText(/Cancellation reason not recorded \(unknown\)/)).toBeInTheDocument();
    expect(group.getByText(cancelledRpc)).toBeInTheDocument();
    fireEvent.click(
      group.getByRole("button", {
        name: "Details: T1430 review · session 42 — Quiet-turn status checks",
      }),
    );
    expect(
      group.getByText(/No completed check recorded; history may be absent or reset/),
    ).toBeInTheDocument();
    const assertNoRoutineHistory = () => {
      expect(group.queryByText(/Routine inactive history/i)).not.toBeInTheDocument();
      expect(
        group.queryByText(/Session context unavailable · routin…-owner/),
      ).not.toBeInTheDocument();
      expect(document.getElementById("session-maintenance-history")).toBeNull();
    };
    assertNoRoutineHistory();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    assertNoRoutineHistory();
    view.unmount();
    const reopened = renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store });
    await act(async () => Promise.resolve());
    const reopenedGroup = screen.getByRole("article", { name: "Quiet-turn status checks" });
    expect(reopenedGroup).not.toHaveTextContent(/Routine inactive history|routin…-owner/i);
    expect(reopenedGroup).toHaveTextContent(/does not measure task progress or health/);
    reopened.unmount();
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  } finally {
    view.unmount();
    cancelled.dispose();
    never.dispose();
    unavailable.dispose();
    history.dispose();
  }
});
