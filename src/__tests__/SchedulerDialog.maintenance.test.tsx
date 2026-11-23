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

it("omits quiet-turn content during loading, empty, running and completed refresh/reopen without affecting observations", async () => {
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
  const root = "/quiet-turn-absence";
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root })));
  const renderDialog = () => renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store });
  const assertAbsent = () => {
    const dialog = screen.getByRole("dialog", { name: "Scheduler" });
    expect(dialog).not.toHaveTextContent(/quiet.turn|status.check|quiet-session/i);
    expect(screen.queryByRole("article", { name: /Quiet-turn/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Quiet-turn|Details:/ })).not.toBeInTheDocument();
    expect(
      dialog.querySelector(
        ".scheduler-maintenance, .scheduler-session-instance, #session-maintenance-checks",
      ),
    ).toBeNull();
    expect(screen.getAllByRole("article")).toHaveLength(9);
    expect(screen.getByRole("article", { name: "Task launch queue" })).toBeInTheDocument();
  };
  const refresh = async () => {
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    assertAbsent();
  };
  const view = renderDialog();
  expect(screen.getByText("Loading native collection…")).toBeInTheDocument();
  assertAbsent();
  await act(async () => resolve([]));
  assertAbsent();
  const observer = observeJob("session-liveness", root, "quiet-session");
  const peer = observeJob("session-liveness", root, "quiet-session-peer");
  try {
    const disclosure = screen.getByRole("button", { name: "Storage diagnostics" });
    fireEvent.click(disclosure);
    for (const outcome of ["success", "failure", "cancelled", "unavailable"] as const) {
      observer.finish(observer.start(), outcome);
      peer.finish(peer.start(), "success");
      const retained = readFrontendSchedulerObservations().find(
        (cell) => cell.instance === "quiet-session",
      );
      expect(retained?.latest?.outcome).toBe(outcome);
      await refresh();
      expect(
        readFrontendSchedulerObservations().find((cell) => cell.instance === "quiet-session"),
      ).toEqual(retained);
      expect(disclosure).toHaveAttribute("aria-expanded", "true");
    }
    observer.finish(observer.start(), "failure");
    observer.start(); // A current attempt and retained failure must both stay unexposed.
    await refresh();
    observer.active(false);
    await refresh();
    invoke.mockRejectedValue(new Error("native unavailable"));
    await refresh();
    expect(screen.getByText(/Native collection unavailable/)).toBeInTheDocument();
    const beforeClose = readFrontendSchedulerObservations();
    view.unmount();
    const reopened = renderDialog();
    await act(async () => Promise.resolve());
    assertAbsent();
    expect(readFrontendSchedulerObservations()).toEqual(beforeClose);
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
    observer.dispose();
    peer.dispose();
  }
});
