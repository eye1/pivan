import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { SchedulerDialog } from "../features/preferences/ui/SchedulerDialog";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { observeJob } from "../lib/schedulerObservations";
import type { JobObservation } from "../shared/schedulerObservations";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const native: JobObservation[] = [
  {
    jobId: "remote-ci",
    workspaceRoot: "/scheduler-fixture",
    instance: "workspace",
    generation: 1,
    active: true,
    schedule: "Immediate; 120s minimum between starts",
    current: { id: 3, startedAt: 100, finishedAt: null, outcome: null },
    latest: { id: 2, startedAt: 50, finishedAt: 60, outcome: "success" },
  },
];
beforeEach(() => {
  invoke.mockReset().mockResolvedValue(native);
});
afterEach(() => {
  vi.useRealTimers();
});
function renderDialog(onClose = vi.fn()) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/scheduler-fixture" })));
  return { ...renderWithProviders(<SchedulerDialog onClose={onClose} />, { store }), onClose };
}
it("renders all definitions and actual facts collected with the modal closed; reopen/read/dispose request only snapshots", async () => {
  const observer = observeJob("task-reconcile", "/scheduler-fixture");
  observer.finish(observer.start(), "failure");
  const view = renderDialog();
  await waitFor(() =>
    expect(screen.queryByText("Loading native collection…")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("dialog", { name: "Scheduler" })).toBeInTheDocument();
  const row = within(screen.getByRole("article", { name: "Remote CI monitor" }));
  expect(row.getByText("Running")).toBeInTheDocument();
  expect(row.getByText("success")).toBeInTheDocument();
  expect(row.getByText(/120s minimum/)).toBeInTheDocument();
  expect(
    within(
      screen.getByRole("article", { name: "Task-start / successor reconciliation" }),
    ).getByText("failure"),
  ).toBeInTheDocument();
  expect(screen.getAllByRole("article")).toHaveLength(11);
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Tab" });
  expect(screen.getByLabelText("Recurring background jobs")).toHaveFocus();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(view.onClose).toHaveBeenCalledTimes(1);
  view.unmount();
  const reopened = renderDialog();
  await waitFor(() =>
    expect(
      within(
        screen.getByRole("article", { name: "Task-start / successor reconciliation" }),
      ).getByText("failure"),
    ).toBeInTheDocument(),
  );
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(reopened.onClose).toHaveBeenCalledTimes(1);
  reopened.unmount();
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
  observer.dispose();
});
it("distinguishes workspace-state validation from safe cleanup without claiming that success deleted anything", async () => {
  invoke.mockResolvedValue([
    {
      ...native[0],
      jobId: "retention",
      current: null,
    },
  ]);
  renderDialog();
  const validation = within(screen.getByRole("article", { name: "Workspace state validation" }));
  expect(validation.getByText(/validates local harness and task state/i)).toBeInTheDocument();
  expect(validation.getByText(/repairs generated summaries/i)).toBeInTheDocument();
  expect(
    validation.getByText(/does not delete task worktrees or run hosted GitHub CI/i),
  ).toBeInTheDocument();
  const cleanup = within(
    screen.getByRole("article", { name: "Task worktree and scratch cleanup" }),
  );
  expect(
    cleanup.getByText(
      /source worktrees six hours after latest task closure and task scratch after seven days/i,
    ),
  ).toBeInTheDocument();
  expect(cleanup.getByText(/independent safety rules/i)).toBeInTheDocument();
  expect(
    cleanup.getByText(/Immediate at open\/resume; hourly after completion/i),
  ).toBeInTheDocument();
  expect(cleanup.getByText(/not whole workspace folders or branch refs/i)).toBeInTheDocument();
  expect(cleanup.getByText(/success may mean nothing was eligible to remove/i)).toBeInTheDocument();
  expect(await cleanup.findByText("success")).toBeInTheDocument();
  expect(cleanup.queryByText("Deleted")).not.toBeInTheDocument();
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
});
it("explains process-only safe cleanup and diagnostic heartbeat without overstating success", async () => {
  invoke.mockResolvedValue([{ ...native[0], jobId: "heartbeat", current: null }]);
  const view = renderDialog();
  const cleanup = within(screen.getByRole("article", { name: "Stale dev-process cleanup" }));
  expect(cleanup.getByText(/leftover task-testing servers or app processes/i)).toBeInTheDocument();
  expect(cleanup.getByText(/orphaned Vite dev server/i)).toBeInTheDocument();
  expect(cleanup.getByText(/free memory and resources/i)).toBeInTheDocument();
  expect(cleanup.getByText(/safe-only task and ownership checks/i)).toBeInTheDocument();
  expect(cleanup.getByText(/skip active, protected or ambiguous groups/i)).toBeInTheDocument();
  expect(cleanup.getByText(/processes, not files or worktrees/i)).toBeInTheDocument();
  expect(cleanup.getByText(/success means no errors were reported/i)).toBeInTheDocument();
  expect(cleanup.getByText(/nothing may have been stopped/i)).toBeInTheDocument();
  const heartbeat = within(screen.getByRole("article", { name: "Native lifecycle heartbeat" }));
  expect(
    heartbeat.getByText(/periodically writes a bounded native-app diagnostic log entry/i),
  ).toBeInTheDocument();
  expect(heartbeat.getByText(/troubleshoot lifecycle gaps/i)).toBeInTheDocument();
  expect(heartbeat.getByText(/success means the entry was written/i)).toBeInTheDocument();
  expect(
    heartbeat.getByText(/not that the UI is responsive or tasks are healthy/i),
  ).toBeInTheDocument();
  expect(heartbeat.getByText(/does not restart or recover sessions or jobs/i)).toBeInTheDocument();
  expect(await heartbeat.findByText("success")).toBeInTheDocument();
  view.unmount();
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
});
it.each([true, false])(
  "omits both intro lines with valid dialog labeling and workspace filtering (workspace selected: %s)",
  async (selected) => {
    invoke.mockResolvedValue([
      ...native,
      { ...native[0], workspaceRoot: "/other-workspace", instance: "other workspace" },
    ]);
    const store = createTestStore();
    if (selected)
      store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/scheduler-fixture" })));
    renderWithProviders(<SchedulerDialog onClose={vi.fn()} />, { store });
    const dialog = screen.getByRole("dialog", { name: "Scheduler" });
    expect(dialog).not.toHaveAttribute("aria-describedby");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)).toHaveTextContent(
      "Scheduler",
    );
    expect(screen.queryByText(/Read-only execution health since launch/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Scope:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/No workspace selected/)).not.toBeInTheDocument();
    expect(dialog.querySelector("#scheduler-description, .scheduler-scope")).toBeNull();
    expect(screen.getAllByRole("article")).toHaveLength(11);
    await waitFor(() =>
      expect(screen.queryByText("Loading native collection…")).not.toBeInTheDocument(),
    );
    const remote = within(screen.getByRole("article", { name: "Remote CI monitor" }));
    expect(remote.queryByText("Running") !== null).toBe(selected);
    expect(remote.queryByText("other workspace", { exact: false })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Tab" });
    expect(screen.getByLabelText("Recurring background jobs")).toHaveFocus();
    fireEvent.keyDown(screen.getByLabelText("Recurring background jobs"), {
      key: "Tab",
      shiftKey: true,
    });
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  },
);
it("separates unavailable native collection, inactive inventory and previous frontend result", async () => {
  invoke.mockRejectedValue(new Error("unsupported installed command"));
  renderDialog();
  await screen.findByText(/Native collection unavailable/);
  expect(
    within(screen.getByRole("article", { name: "Remote CI monitor" })).getAllByText("Unavailable"),
  ).toHaveLength(2);
  expect(
    within(screen.getByRole("article", { name: "Network recovery" })).getByText("Inactive"),
  ).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("get_scheduler_observations");
});
it("keeps DOM interest order across polling, conditional activity, unavailable collection and reopen", async () => {
  vi.useFakeTimers();
  const expected = [
    "Task-start / successor reconciliation",
    "Remote CI monitor",
    "Workspace state validation",
    "Automatic workspace Git",
    "Task worktree and scratch cleanup",
    "Stale dev-process cleanup",
    "Native lifecycle heartbeat",
    "Memory snapshot sampling",
    "Session receipt reconciliation",
    "Quiet-session liveness",
    "Network recovery",
  ];
  const assertOrder = () =>
    expect(screen.getAllByRole("article").map((row) => row.getAttribute("aria-label"))).toEqual(
      expected,
    );
  const refresh = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    assertOrder();
  };
  const observer = observeJob("network-recovery", "/scheduler-fixture", "[fixture] outage");
  try {
    const view = renderDialog();
    assertOrder(); // Initial loading/unavailable projection.
    await act(async () => {
      await Promise.resolve();
    });
    assertOrder();
    observer.finish(observer.start(), "failure");
    observer.active(false);
    invoke.mockResolvedValue([{ ...native[0], active: false, current: null }]);
    await refresh();
    const recovery = within(screen.getByRole("article", { name: "Network recovery" }));
    expect(recovery.getByText("Inactive")).toBeInTheDocument();
    expect(recovery.getByText("failure")).toBeInTheDocument();
    observer.active(true);
    observer.start();
    invoke.mockResolvedValue([]);
    await refresh();
    expect(recovery.getByText("Running")).toBeInTheDocument();
    expect(recovery.getByText("failure")).toBeInTheDocument();
    invoke.mockRejectedValue(new Error("collection unavailable"));
    await refresh();
    expect(screen.getByText(/Native collection unavailable/)).toBeInTheDocument();
    view.unmount();
    invoke.mockResolvedValue(native);
    const reopened = renderDialog();
    await act(async () => {
      await Promise.resolve();
    });
    assertOrder();
    expect(
      within(screen.getByRole("article", { name: "Network recovery" })).getByText("Running"),
    ).toBeInTheDocument();
    reopened.unmount();
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  } finally {
    observer.dispose();
  }
});
it("does read-only completion-delayed refresh while open and stops it on unmount", async () => {
  vi.useFakeTimers();
  const view = renderDialog();
  await act(async () => {
    await Promise.resolve();
  });
  expect(invoke).toHaveBeenCalledTimes(1);
  await act(async () => {
    vi.advanceTimersByTime(2000);
    await Promise.resolve();
  });
  expect(invoke).toHaveBeenCalledTimes(2);
  view.unmount();
  await act(async () => {
    vi.advanceTimersByTime(20_000);
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});
