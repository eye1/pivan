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
function renderDialog(onClose = vi.fn(), root: string | null = "/scheduler-fixture") {
  const store = createTestStore();
  if (root) store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root })));
  return { ...renderWithProviders(<SchedulerDialog onClose={onClose} />, { store }), onClose };
}
it("renders visible jobs and actual facts collected with the modal closed; reopen/read/dispose request only snapshots", async () => {
  const view = renderDialog();
  await waitFor(() =>
    expect(screen.queryByText("Loading native collection…")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("dialog", { name: "Scheduler" })).toBeInTheDocument();
  const row = within(screen.getByRole("article", { name: "Remote CI monitor" }));
  expect(row.getByText("Running")).toBeInTheDocument();
  expect(row.getByText("success")).toBeInTheDocument();
  expect(row.getByText(/· executed in 10ms/)).toBeInTheDocument();
  expect(row.getByText("Current run").nextElementSibling).toHaveTextContent(
    `workspace: ${new Date(100).toLocaleString()}`,
  );
  expect(row.queryByText(/· finished/)).not.toBeInTheDocument();
  expect(row.getByText(/120s minimum/)).toBeInTheDocument();
  expect(screen.getByRole("article", { name: "Storage usage estimates" })).toHaveTextContent(
    "Opening Files or Scheduler never requests a scan",
  );
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Tab" });
  expect(screen.getByLabelText("Recurring background jobs")).toHaveFocus();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(view.onClose).toHaveBeenCalledTimes(1);
  view.unmount();
  const reopened = renderDialog();
  expect(
    await within(screen.getByRole("article", { name: "Remote CI monitor" })).findByText("success"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(reopened.onClose).toHaveBeenCalledTimes(1);
  reopened.unmount();
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
});
it("shows captured storage progress separately from an unrelated failure and remains passive on reopen", async () => {
  const storage: JobObservation = {
    ...native[0],
    jobId: "storage-usage",
    current: null,
    latest: {
      id: 7,
      startedAt: 10,
      finishedAt: 20,
      outcome: "incomplete",
      storageUsage: {
        stage: "verifying",
        cause: "entry-budget",
        steps: 11,
        coveredSteps: 99,
        sharedInodes: 3,
        unresolvedShared: 2,
      },
    },
  };
  invoke.mockResolvedValue([
    storage,
    {
      ...native[0],
      jobId: "retention",
      current: null,
      latest: { ...native[0].latest!, outcome: "failure" },
    },
  ]);
  for (let i = 0; i < 2; i++) {
    const view = renderDialog();
    await waitFor(() =>
      expect(screen.queryByText("Loading native collection…")).not.toBeInTheDocument(),
    );
    const row = screen.getByRole("article", { name: "Storage usage estimates" });
    expect(within(row).getByText("Incomplete")).not.toHaveClass("scheduler-result--failure");
    expect(row).toHaveTextContent("Entry limit; continuation retained");
    expect(row).toHaveTextContent("99 in this sweep; 3 shared identities, 2 unresolved");
    expect(
      screen.getByRole("article", { name: "Task and system temp folder cleanup" }),
    ).toHaveTextContent("Failure");
    fireEvent.keyDown(window, { key: "Escape" });
    view.unmount();
  }
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
});
it.each([
  ["best-effort-v1", "complete", "Best-effort estimated coverage complete"],
  ["best-effort-v1", "filesystem-changed", "Physical boundary changed; unsafe coverage rejected"],
  [undefined, "complete", "Verified coverage complete"],
  [undefined, "filesystem-changed", "Filesystem changed; coverage invalidated"],
] as const)(
  "distinguishes sampling %s and cause %s without inventing legacy churn",
  async (sampling, cause, copy) => {
    invoke.mockResolvedValue([
      {
        ...native[0],
        jobId: "storage-usage",
        current: null,
        latest: {
          id: 8,
          startedAt: 20,
          finishedAt: 30,
          outcome: cause === "complete" ? "success" : "failure",
          storageUsage: {
            sampling,
            ...(sampling ? { churnObserved: true } : {}),
            stage: cause === "complete" ? "complete" : "invalidated",
            cause,
            steps: 12,
            coveredSteps: 100,
            sharedInodes: 0,
            unresolvedShared: 0,
          },
        },
      },
    ]);
    const view = renderDialog();
    await waitFor(() => expect(screen.getByText(new RegExp(copy))).toBeInTheDocument());
    const row = screen.getByRole("article", { name: "Storage usage estimates" });
    expect(row.textContent?.includes("Descendant churn observed")).toBe(Boolean(sampling));
    expect(row.textContent?.includes("not an atomic total or lower bound")).toBe(Boolean(sampling));
    view.unmount();
  },
);

it.each(["storage-usage", "retention"])(
  "colors only the Failure heading for %s and clears styling on refresh/reopen",
  async (jobId) => {
    vi.useFakeTimers();
    const observation: JobObservation = {
      ...native[0],
      jobId,
      current: null,
      latest: { ...native[0].latest!, outcome: "failure" },
    };
    invoke.mockResolvedValue([observation]);
    const view = renderDialog();
    const label =
      jobId === "storage-usage" ? "Storage usage estimates" : "Task and system temp folder cleanup";
    const assertHeading = (state: string) => {
      const article = screen.getByRole("article", { name: label });
      const heading = article.querySelector(".scheduler-job-heading > strong")!;
      expect(heading).toHaveTextContent(new RegExp(`^${state}$`));
      expect(heading.classList.contains("scheduler-result--failure")).toBe(state === "Failure");
      expect(heading).not.toHaveClass("scheduler-result");
      return within(article);
    };
    const refresh = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    };
    await act(async () => {
      await Promise.resolve();
    });
    expect(assertHeading("Failure").getByText("failure")).toHaveClass("scheduler-result--failure");
    observation.current = native[0].current;
    await refresh();
    expect(assertHeading("Running").getByText("failure")).toHaveClass("scheduler-result--failure");
    observation.current = null;
    observation.active = false;
    await refresh();
    expect(assertHeading("Inactive").getByText("failure")).toHaveClass("scheduler-result--failure");
    observation.active = true;
    for (const [outcome, state] of [
      ["success", "Success"],
      ["cancelled", "Cancelled"],
      ["unavailable", "Unavailable"],
      ["failure", "Failure"],
    ] as const) {
      observation.latest = { ...observation.latest!, outcome };
      await refresh();
      assertHeading(state);
    }
    observation.latest = null;
    await refresh();
    assertHeading("Never run");
    invoke.mockRejectedValue(new Error("collection unavailable"));
    await refresh();
    assertHeading("Unavailable");
    view.unmount();
    observation.latest = { ...native[0].latest!, outcome: "success" };
    invoke.mockResolvedValue([observation]);
    const reopened = renderDialog();
    await act(async () => {
      await Promise.resolve();
    });
    assertHeading("Success");
    reopened.unmount();
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  },
);
it("does not revive a retired backup row from old observations; reopen remains read-only", async () => {
  invoke.mockResolvedValue([{ ...native[0], jobId: "artifact-backup" }]);
  const view = renderDialog();
  await waitFor(() => expect(screen.queryByText("Loading native collection…")).toBeNull());
  expect(screen.queryByRole("article", { name: "Artifact Drive backup" })).toBeNull();
  expect(
    screen.getByRole("article", { name: "Task and system temp folder cleanup" }),
  ).toBeInTheDocument();
  view.unmount();
  renderDialog();
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(/Backup attempt|Drive backup/)).toBeNull();
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
});
it.each(["success", "failure", "cancelled", "unavailable"] as const)(
  "preserves completed %s styling, start and instance with stable duration across reopen",
  async (outcome) => {
    const startedAt = 1_000_000;
    invoke.mockResolvedValue([
      {
        ...native[0],
        instance: "[fixture] prior completion",
        latest: { id: 2, startedAt, finishedAt: startedAt + 7120, outcome },
      },
    ]);
    const assertCompletion = async () => {
      const row = within(screen.getByRole("article", { name: "Remote CI monitor" }));
      const result = await row.findByText(outcome);
      expect(result).toHaveClass(`scheduler-result--${outcome}`);
      expect(result.parentElement).toHaveTextContent(
        `${outcome} · started ${new Date(startedAt).toLocaleString()} · executed in 7s 120ms · [fixture] prior completion`,
      );
      expect(row.getByText("Running")).toBeInTheDocument();
      expect(row.getByText("Current run")).toBeInTheDocument();
      expect(row.queryByText(/· finished/)).not.toBeInTheDocument();
    };
    const view = renderDialog();
    await assertCompletion();
    view.unmount();
    const reopened = renderDialog();
    await assertCompletion();
    reopened.unmount();
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  },
);
it.each([
  [49, "—"],
  [50, "0s"],
  [60_050, "1m 0s"],
])(
  "renders finishedAt %s as executed in %s without changing outcome",
  async (finishedAt, display) => {
    invoke.mockResolvedValue([
      { ...native[0], current: null, latest: { ...native[0].latest!, finishedAt } },
    ]);
    renderDialog();
    const row = within(screen.getByRole("article", { name: "Remote CI monitor" }));
    const result = await row.findByText("success");
    expect(result.parentElement).toHaveTextContent(`· executed in ${display}`);
    expect(row.queryByText(/· finished/)).not.toBeInTheDocument();
  },
);
it.each([null, NaN, Infinity])(
  "preserves native collection rejection for malformed completed finishedAt %s",
  async (finishedAt) => {
    invoke.mockResolvedValue([
      { ...native[0], current: null, latest: { ...native[0].latest!, finishedAt } },
    ]);
    renderDialog();
    await screen.findByText(/Native collection unavailable/);
    const row = within(screen.getByRole("article", { name: "Remote CI monitor" }));
    expect(row.getAllByText("Unavailable")).toHaveLength(2);
    expect(row.queryByText("success")).not.toBeInTheDocument();
    expect(row.queryByText(/executed in/)).not.toBeInTheDocument();
  },
);
it("uses the same duration for frontend facts and leaves no-completion rows unchanged", async () => {
  const now = vi.spyOn(Date, "now");
  const observer = observeJob("process-cleanup", "/scheduler-fixture", "[fixture] frontend");
  try {
    now.mockReturnValue(1000);
    const attempt = observer.start();
    now.mockReturnValue(8120);
    observer.finish(attempt, "success");
    now.mockReturnValue(9000);
    observer.start();
    renderDialog();
    await waitFor(() =>
      expect(screen.queryByText("Loading native collection…")).not.toBeInTheDocument(),
    );
    const group = within(screen.getByRole("article", { name: "Stale dev-process cleanup" }));
    expect(await group.findByText(/· executed in 7s 120ms/)).toBeInTheDocument();
    expect(group.getByText("Running")).toBeInTheDocument();
    expect(group.getByText("Current run").nextElementSibling).toHaveTextContent(
      "[fixture] frontend",
    );
    const never = within(screen.getByRole("article", { name: "Native lifecycle heartbeat" }));
    expect(never.getByText("Never run (no completion observed)")).toBeInTheDocument();
    expect(never.queryByText(/executed in/)).not.toBeInTheDocument();
  } finally {
    observer.dispose();
    now.mockRestore();
  }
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
    screen.getByRole("article", { name: "Task and system temp folder cleanup" }),
  );
  expect(cleanup.getByText(/removes eligible closed-task worktrees, scratch/i)).toBeInTheDocument();
  expect(cleanup.getByText(/old items in the system temp folder/i)).toBeInTheDocument();
  expect(cleanup.getByText(/using App Settings retention periods/i)).toBeInTheDocument();
  expect(
    cleanup.getByText(/Immediate at open\/resume; hourly after completion/i),
  ).toBeInTheDocument();
  expect(cleanup.getByText(/origin-only feature branches/i)).toBeInTheDocument();
  expect(cleanup.getByText(/local branches and workspace folders stay/i)).toBeInTheDocument();
  expect(cleanup.getByText(/success may remove nothing/i)).toBeInTheDocument();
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
  expect(
    cleanup.getByText(/safely stops eligible leftover task-testing processes/i),
  ).toBeInTheDocument();
  expect(cleanup.getByText(/success may mean no process was stopped/i)).toBeInTheDocument();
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
it("keeps the cleanup summaries compact", () => {
  renderDialog();
  const summaries = [
    within(screen.getByRole("article", { name: "Stale dev-process cleanup" })).getByText(
      /safely stops eligible/i,
    ),
    within(screen.getByRole("article", { name: "Task and system temp folder cleanup" })).getByText(
      /removes eligible closed-task/i,
    ),
  ];
  for (const summary of summaries) {
    expect(summary.textContent!.trim().split(/\s+/).length).toBeLessThan(40);
  }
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
it("separates unavailable native collection from a retained frontend result", async () => {
  const observer = observeJob("process-cleanup", "/scheduler-fixture", "[fixture] frontend");
  observer.finish(observer.start(), "failure");
  observer.active(false);
  try {
    invoke.mockRejectedValue(new Error("unsupported installed command"));
    renderDialog();
    await screen.findByText(/Native collection unavailable/);
    expect(
      within(screen.getByRole("article", { name: "Remote CI monitor" })).getAllByText(
        "Unavailable",
      ),
    ).toHaveLength(2);
    const frontend = within(screen.getByRole("article", { name: "Stale dev-process cleanup" }));
    expect(frontend.getByText("Inactive")).toBeInTheDocument();
    expect(frontend.getByText("failure").parentElement).toHaveTextContent("[fixture] frontend");
    expect(invoke).toHaveBeenCalledWith("get_scheduler_observations");
  } finally {
    observer.dispose();
  }
});
it("keeps the visible job inventory in order as background observations change, refresh and reopen", async () => {
  vi.useFakeTimers();
  const expected = [
    "Workspace state validation",
    "Automatic workspace Git",
    "Remote CI monitor",
    "Task and system temp folder cleanup",
    "Stale dev-process cleanup",
    "Storage usage estimates",
    "Native lifecycle heartbeat",
  ];
  const assertOrder = () => {
    const list = screen.getByLabelText("Recurring background jobs");
    expect(within(list).getAllByRole("article")).toEqual(
      expected.map((name) => within(list).getByRole("article", { name })),
    );
    expect(Array.from(list.children, (row) => row.getAttribute("aria-label"))).toEqual(expected);
  };
  const refresh = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    assertOrder();
  };
  const observer = observeJob("process-cleanup", "/scheduler-fixture", "[fixture] failure");
  const memory = observeJob("memory", null, "[fixture] sampling");
  const queue = observeJob("task-reconcile", "/scheduler-fixture", "[fixture] reconciliation");
  memory.finish(memory.start(), "success");
  queue.finish(queue.start(), "failure");
  try {
    const view = renderDialog();
    assertOrder();
    await act(async () => {
      await Promise.resolve();
    });
    assertOrder();
    memory.finish(memory.start(), "failure");
    memory.start();
    queue.start();
    await refresh();
    observer.finish(observer.start(), "failure");
    observer.active(false);
    invoke.mockResolvedValue([{ ...native[0], active: false, current: null }]);
    await refresh();
    const recovery = within(screen.getByRole("article", { name: "Stale dev-process cleanup" }));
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
      within(screen.getByRole("article", { name: "Stale dev-process cleanup" })).getByText(
        "Running",
      ),
    ).toBeInTheDocument();
    reopened.unmount();
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  } finally {
    observer.dispose();
    memory.dispose();
    queue.dispose();
  }
});
it("cycles forward/reverse through disclosure, retains modal closure and restores opener focus", async () => {
  const opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
  const view = renderDialog();
  await waitFor(() =>
    expect(screen.queryByText("Loading native collection…")).not.toBeInTheDocument(),
  );
  const close = screen.getByRole("button", { name: "Close" });
  const list = screen.getByLabelText("Recurring background jobs");
  const disclosure = screen.getByRole("button", { name: "Storage diagnostics" });
  const assertTabCycle = () => {
    const controls = [list, disclosure, close];
    for (const [index, from] of controls.entries()) {
      for (const shiftKey of [false, true]) {
        from.focus();
        fireEvent.keyDown(from, { key: "Tab", shiftKey });
        expect(
          controls[(index + (shiftKey ? -1 : 1) + controls.length) % controls.length],
        ).toHaveFocus();
      }
    }
  };
  assertTabCycle();
  fireEvent.click(disclosure);
  expect(disclosure).toHaveAttribute("aria-expanded", "true");
  assertTabCycle();
  fireEvent.keyDown(disclosure, { key: "Escape" });
  expect(view.onClose).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("presentation"));
  expect(view.onClose).toHaveBeenCalledTimes(2);
  view.unmount();
  expect(opener).toHaveFocus();
  opener.remove();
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
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
  view.unmount();
  await act(async () => {
    vi.advanceTimersByTime(20_000);
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});
