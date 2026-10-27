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
it("distinguishes loading/empty, exact labels, unknown cancellations, unavailable review and routine history without effects", async () => {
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
  expect(screen.queryByText("No recorded maintenance failures")).not.toBeInTheDocument();
  await act(async () => resolve([]));
  expect(screen.getByText("No maintenance observations recorded")).toBeInTheDocument();
  const rpc = "long-rpc-session-identity-123456789";
  const cancelled = observeJob("session-receipts", "/attention-fixture", rpc);
  const never = observeJob("session-liveness", "/attention-fixture", rpc);
  const unavailable = observeJob(
    "session-liveness",
    "/attention-fixture",
    "retired-long-session-987654321",
  );
  const history = observeJob("session-receipts", "/attention-fixture", "routine-history-owner");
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
    const group = within(screen.getByRole("article", { name: "Session maintenance" }));
    expect(group.getByText("Monitoring 1 session · 1 check running")).toBeInTheDocument();
    expect(group.getByText("No recorded maintenance failures")).toBeInTheDocument();
    expect(group.getByText(/1 unavailable results/)).toBeInTheDocument();
    expect(group.getByText(/Evidence unavailable/)).toBeInTheDocument();
    expect(group.getByText(/Session context unavailable · retire…654321/)).toBeInTheDocument();
    expect(group.queryByText("routine-history-owner")).not.toBeInTheDocument();
    fireEvent.click(group.getByRole("button", { name: "Session maintenance" }));
    expect(group.getAllByText(/T1430 review · session 42/)).toHaveLength(2);
    fireEvent.click(
      group.getByRole("button", {
        name: "Details: T1430 review · session 42 — Session receipt reconciliation",
      }),
    );
    expect(group.getByText(/Cancellation reason not recorded \(unknown\)/)).toBeInTheDocument();
    expect(group.getByText(rpc)).toBeInTheDocument();
    fireEvent.click(
      group.getByRole("button", {
        name: "Details: T1430 review · session 42 — Quiet-session liveness",
      }),
    );
    expect(
      group.getByText(/No completed check recorded; history may be absent or reset/),
    ).toBeInTheDocument();
    fireEvent.click(group.getByRole("button", { name: /Routine inactive history/ }));
    expect(group.getByText(/Session context unavailable · routin…-owner/)).toBeInTheDocument();
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(group.getByRole("button", { name: /Routine inactive history/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(group.getByText(/overdue\/unanswered status cannot be established/)).toBeInTheDocument();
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
