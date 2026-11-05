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
  expect(row.getByText(/· executed in 10ms/)).toBeInTheDocument();
  expect(row.getByText("Current run").nextElementSibling).toHaveTextContent(
    `workspace: ${new Date(100).toLocaleString()}`,
  );
  expect(row.queryByText(/· finished/)).not.toBeInTheDocument();
  expect(row.getByText(/120s minimum/)).toBeInTheDocument();
  expect(
    within(screen.getByRole("article", { name: "Task launch queue" })).getByText("failure"),
  ).toBeInTheDocument();
  expect(screen.getAllByRole("article")).toHaveLength(11); // Recovery definition retired.
  expect(screen.getByRole("article", { name: "Storage usage estimates" })).toHaveTextContent(
    "Opening Files or Scheduler never requests a scan",
  );
  expect(
    within(screen.getByRole("article", { name: "Artifact Drive backup" })).getByText(
      "Artifacts events + hourly fallback; all starts at least 5 min apart",
    ),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  fireEvent.keyDown(screen.getByRole("button", { name: "Close" }), { key: "Tab" });
  expect(screen.getByLabelText("Recurring background jobs")).toHaveFocus();
  fireEvent.keyDown(window, { key: "Escape" });
  expect(view.onClose).toHaveBeenCalledTimes(1);
  view.unmount();
  const reopened = renderDialog();
  await waitFor(() =>
    expect(
      within(screen.getByRole("article", { name: "Task launch queue" })).getByText("failure"),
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
      screen.getByRole("article", { name: "Task worktree, scratch and origin cleanup" }),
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
      jobId === "storage-usage"
        ? "Storage usage estimates"
        : "Task worktree, scratch and origin cleanup";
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
it("shows the captured backup attempt detail while a different attempt runs; reopen remains read-only", async () => {
  invoke.mockResolvedValue([
    {
      ...native[0],
      jobId: "artifact-backup",
      latest: {
        id: 2,
        startedAt: 50,
        finishedAt: 60,
        outcome: "failure",
        artifactBackup: {
          runId: 7,
          target: "drive:old-folder",
          error:
            "[verification / verification] Remote identity refused. Check fresh MD5. Known counts: uploaded=1",
        },
      },
    },
  ]);
  const view = renderDialog();
  const row = within(screen.getByRole("article", { name: "Artifact Drive backup" }));
  expect(await row.findByText(/Backup attempt 7 → drive:old-folder/)).toHaveTextContent(
    "Check fresh MD5",
  );
  expect(row.getByText(/Backup attempt 7/)).toHaveTextContent("uploaded=1");
  expect(row.getByText("Running")).toBeInTheDocument();
  view.unmount();
  renderDialog();
  expect(await screen.findByText(/Backup attempt 7 → drive:old-folder/)).toBeInTheDocument();
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
});
it("does not attribute a legacy failure to current Settings", async () => {
  invoke.mockResolvedValue([
    {
      ...native[0],
      jobId: "artifact-backup",
      current: null,
      latest: { ...native[0].latest!, outcome: "failure" },
    },
  ]);
  renderDialog();
  expect(await screen.findByText(/Failure detail unavailable for this attempt/)).toHaveTextContent(
    "compare captured target and start time",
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
  const observer = observeJob("session-liveness", "/scheduler-fixture", "[fixture] frontend");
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
    fireEvent.click(screen.getByRole("button", { name: "Quiet-turn status checks" }));
    fireEvent.click(
      screen.getByRole("button", {
        name: "Details: [fixture] frontend — Quiet-turn status checks",
      }),
    );
    const group = within(screen.getByRole("article", { name: "Quiet-turn status checks" }));
    expect(await group.findByText(/· executed in 7s 120ms/)).toBeInTheDocument();
    expect(group.getByText(/Maintenance check completed successfully/)).toBeInTheDocument();
    expect(group.getByText(/Check running now/)).toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Session receipt reconciliation" }),
    ).not.toBeInTheDocument();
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
    screen.getByRole("article", { name: "Task worktree, scratch and origin cleanup" }),
  );
  expect(cleanup.getByText(/removes eligible closed-task worktrees, scratch/i)).toBeInTheDocument();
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
it("keeps the three summaries compact without losing quiet-turn limitations", () => {
  renderDialog();
  const summaries = [
    within(screen.getByRole("article", { name: "Stale dev-process cleanup" })).getByText(
      /safely stops eligible/i,
    ),
    within(
      screen.getByRole("article", { name: "Task worktree, scratch and origin cleanup" }),
    ).getByText(/removes eligible closed-task/i),
    within(screen.getByRole("article", { name: "Quiet-turn status checks" })).getByText(
      /checks quiet running Pi turns/i,
    ),
  ];
  for (const summary of summaries) {
    // A short summary, not the previous policy paragraphs (49–89 words).
    expect(summary.textContent!.trim().split(/\s+/).length).toBeLessThan(40);
  }
  expect(summaries[2]).toHaveTextContent(/only a matching inactive reply can settle a turn/i);
  expect(summaries[2]).toHaveTextContent(/never restarts or replays work/i);
  expect(summaries[2]).toHaveTextContent(/does not measure task progress or health/i);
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
    within(screen.getByRole("article", { name: "Memory snapshot sampling" })).getByText("Inactive"),
  ).toBeInTheDocument();
  expect(invoke).toHaveBeenCalledWith("get_scheduler_observations");
});
it("keeps DOM interest order across polling, conditional activity, unavailable collection and reopen", async () => {
  vi.useFakeTimers();
  const expected = [
    "Workspace state validation",
    "Automatic workspace Git",
    "Remote CI monitor",
    "Artifact Drive backup",
    "Task worktree, scratch and origin cleanup",
    "Stale dev-process cleanup",
    "Storage usage estimates",
    "Native lifecycle heartbeat",
    "Memory snapshot sampling",
    "Task launch queue",
    "Quiet-turn status checks",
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
  const observer = observeJob("process-cleanup", "/scheduler-fixture", "[fixture] failure");
  // Legacy retained observations cannot resurrect a retired logical definition.
  const retired = observeJob("network-recovery", "/scheduler-fixture", "[fixture] legacy");
  retired.finish(retired.start(), "failure");
  const queue = observeJob("task-reconcile", "/scheduler-fixture", "[fixture] order");
  try {
    const view = renderDialog();
    assertOrder(); // Initial loading/unavailable projection.
    await act(async () => {
      await Promise.resolve();
    });
    assertOrder();
    for (const outcome of ["success", "failure", "cancelled", "unavailable"] as const) {
      queue.finish(queue.start(), outcome);
      await refresh();
    }
    queue.start();
    await refresh();
    queue.active(false);
    await refresh();
    observer.finish(observer.start(), "failure");
    observer.active(false);
    invoke.mockResolvedValue([{ ...native[0], active: false, current: null }]);
    await refresh();
    expect(screen.queryByRole("article", { name: "Network recovery" })).not.toBeInTheDocument();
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
    retired.dispose();
    queue.dispose();
  }
});
it("keeps mixed session failures visible collapsed, exposes each instance and preserves expansion on refresh", async () => {
  vi.useFakeTimers();
  const now = vi.spyOn(Date, "now").mockReturnValue(1000);
  const failed = observeJob("session-liveness", "/scheduler-fixture", "[fixture] failed-session");
  const peer = observeJob("session-liveness", "/scheduler-fixture", "[fixture] successful-session");
  const live = observeJob("session-liveness", "/scheduler-fixture", "[fixture] live-session");
  const foreign = observeJob("session-liveness", "/other", "[fixture] foreign-session");
  try {
    failed.finish(failed.start(), "failure");
    failed.active(false);
    now.mockReturnValue(900);
    peer.finish(peer.start(), "success");
    live.finish(live.start(), "failure");
    live.start();
    foreign.finish(foreign.start(), "failure");
    const view = renderDialog();
    await act(async () => {
      await Promise.resolve();
    });
    const group = within(screen.getByRole("article", { name: "Quiet-turn status checks" }));
    const disclosure = group.getByRole("button", { name: "Quiet-turn status checks" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    expect(group.getByText("2 recorded status-check failures")).toBeInTheDocument();
    expect(group.getByText("1 status check running")).toBeInTheDocument();
    expect(group.getAllByText(/Recorded failure/)).toHaveLength(2);
    expect(group.getByText(/failed-session/)).toBeInTheDocument();
    expect(group.getByText(/Check running now/)).toHaveTextContent("Recorded failure");
    expect(
      group.queryByRole("button", { name: /Routine inactive history/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("article", { name: "Session receipt reconciliation" }),
    ).not.toBeInTheDocument();
    fireEvent.click(disclosure);
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(disclosure.getAttribute("aria-controls")!)).not.toHaveAttribute(
      "hidden",
    );
    const receipts = within(
      group.getByRole("article", { name: "Quiet-turn status checks details" }),
    );
    fireEvent.click(
      group.getByRole("button", {
        name: "Details: [fixture] failed-session — Quiet-turn status checks",
      }),
    );
    expect(group.getByText("failure")).toHaveClass("scheduler-result--failure");
    expect(group.getByText(/Owner not eligible/)).toBeInTheDocument();
    expect(receipts.getByText(/successful-session/)).toBeInTheDocument();
    expect(
      group.getByText(/Detailed reason and response deadline unavailable/),
    ).toBeInTheDocument();
    expect(group.queryByText(/foreign-session/)).not.toBeInTheDocument();
    expect(group.getAllByText(/never restarts or replays work/i)).toHaveLength(2);
    invoke.mockRejectedValue(new Error("native unavailable"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(disclosure).toHaveAttribute("aria-expanded", "true");
    expect(group.getByText("2 recorded status-check failures")).toBeInTheDocument();
    expect(
      group.getByRole("button", { name: /^Hide details: \[fixture\] failed-session/ }),
    ).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/Native collection unavailable/)).toBeInTheDocument();
    view.unmount();
    const reopened = renderDialog();
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Quiet-turn status checks" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.getByText("2 recorded status-check failures")).toBeInTheDocument();
    reopened.unmount();
    expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
      true,
    );
  } finally {
    failed.dispose();
    peer.dispose();
    live.dispose();
    foreign.dispose();
    now.mockRestore();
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
  const disclosure = screen.getByRole("button", { name: "Quiet-turn status checks" });
  const assertTabCycle = () => {
    const controls = [
      list,
      screen.getByRole("button", { name: "Storage diagnostics" }),
      ...within(screen.getByRole("article", { name: "Quiet-turn status checks" })).getAllByRole(
        "button",
      ),
      close,
    ];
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
it("distinguishes an active reconciliation owner with no completion from launches or an empty queue", async () => {
  const owner = observeJob("task-reconcile", "/queue-never");
  const view = renderDialog(vi.fn(), "/queue-never");
  try {
    const queue = within(screen.getByRole("article", { name: "Task launch queue" }));
    await waitFor(() =>
      expect(queue.getByText("Active reconciliation owners").nextElementSibling).toHaveTextContent(
        "1",
      ),
    );
    expect(
      queue.getByText("No completed queue check observed; history unavailable."),
    ).toBeInTheDocument();
    expect(queue.getByText("No queue check running")).toBeInTheDocument();
    expect(
      queue.getByText(/already-authorized task-start and successor requests/),
    ).toHaveTextContent("normal launch gates");
    expect(queue.getByText(/Success means the queue check completed/)).toHaveTextContent(
      "not that a task launched, is ready, or the queue is empty",
    );
    expect(queue.getByText(/Owners reconcile requests/)).toHaveTextContent(
      "they are not active tasks",
    );
    expect(
      queue.getByText(/Queue depth and individual launch status are unavailable/),
    ).toBeInTheDocument();
    expect(queue.queryByRole("button")).not.toBeInTheDocument();
  } finally {
    view.unmount();
    owner.dispose();
  }
});
it.each(["success", "failure", "cancelled", "unavailable"] as const)(
  "retains the latest queue %s with owner, start and duration through running, inactivity, native error and reopen",
  async (outcome) => {
    vi.useFakeTimers();
    const root = `/queue-${outcome}`;
    const now = vi.spyOn(Date, "now").mockReturnValue(1000);
    const owner = observeJob("task-reconcile", root, "reconciliation owner");
    const attempt = owner.start();
    now.mockReturnValue(1003);
    owner.finish(attempt, outcome);
    const view = renderDialog(vi.fn(), root);
    const refresh = async () => {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
    };
    const assertResult = () => {
      const queue = screen.getByRole("article", { name: "Task launch queue" });
      const latest = within(queue).getByText("Latest queue check").nextElementSibling;
      expect(latest).toHaveTextContent(
        `${outcome} · started ${new Date(1000).toLocaleString()} · executed in 3ms · owner reconciliation owner`,
      );
      expect(queue).toHaveTextContent("Failure can include an uncertain launch");
      expect(
        queue.textContent?.includes("Earlier successful check times are not retained here"),
      ).toBe(outcome !== "success");
      return within(queue);
    };
    try {
      await act(async () => {
        await Promise.resolve();
      });
      assertResult();
      now.mockReturnValue(2000);
      const running = owner.start();
      await refresh();
      expect(assertResult().getByText("Running")).toBeInTheDocument();
      expect(assertResult().getByText("Current queue check").nextElementSibling).toHaveTextContent(
        `reconciliation owner: ${new Date(2000).toLocaleString()}`,
      );
      owner.active(false);
      invoke.mockRejectedValue(new Error("native collection error"));
      await refresh();
      expect(assertResult().getByText("Inactive")).toBeInTheDocument();
      expect(screen.getByText(/Native collection unavailable/)).toBeInTheDocument();
      view.unmount();
      const reopened = renderDialog(vi.fn(), root);
      await act(async () => {
        await Promise.resolve();
      });
      assertResult();
      reopened.unmount();
      owner.active(true);
      owner.finish(running, "success"); // No new history/last-success archive is introduced.
      expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
        true,
      );
    } finally {
      view.unmount();
      owner.dispose();
      now.mockRestore();
    }
  },
);
it.each(["failure", "unavailable", "cancelled"] as const)(
  "keeps retained queue %s attributable despite a newer peer success, without foreign scope",
  async (outcome) => {
    // Snapshot fixtures supply only the existing DTO; no queue transport is added.
    const base = { ...native[0], workspaceRoot: "/queue-peers" };
    invoke.mockResolvedValue([
      {
        ...base,
        jobId: "task-reconcile",
        active: false,
        current: null,
        instance: "old owner",
        latest: { id: 1, startedAt: 100, finishedAt: 103, outcome },
      },
      { ...base, jobId: "task-reconcile", current: null, instance: "peer owner" },
      { ...base, jobId: "task-reconcile", workspaceRoot: "/other", instance: "foreign owner" },
    ]);
    const view = renderDialog(vi.fn(), "/queue-peers");
    const queue = within(screen.getByRole("article", { name: "Task launch queue" }));
    await waitFor(() =>
      expect(queue.getByText("Latest queue check").nextElementSibling).toHaveTextContent("success"),
    );
    expect(queue.getByText("Retained queue check").nextElementSibling).toHaveTextContent(
      `${outcome} · started ${new Date(100).toLocaleString()} · executed in 3ms · owner old owner · Owner inactive`,
    );
    expect(queue.getByText("Active reconciliation owners").nextElementSibling).toHaveTextContent(
      "1",
    );
    expect(queue.queryByText(/foreign owner/)).not.toBeInTheDocument();
    expect(queue.getByText(/request-specific details are unavailable here/)).toBeInTheDocument();
    view.unmount();
    for (const root of [null, "/unrelated"]) {
      const empty = renderDialog(vi.fn(), root);
      await waitFor(() =>
        expect(screen.queryByText("Loading native collection…")).not.toBeInTheDocument(),
      );
      const scoped = screen.getByRole("article", { name: "Task launch queue" });
      expect(scoped).not.toHaveTextContent("owner old owner");
      expect(scoped).not.toHaveTextContent("owner peer owner");
      expect(scoped).toHaveTextContent("No completed queue check observed; history unavailable");
      empty.unmount();
    }
  },
);
it("rejects a malformed native completed outcome as unavailable without erasing frontend queue evidence", async () => {
  const owner = observeJob("task-reconcile", "/queue-malformed", "frontend owner");
  owner.finish(owner.start(), "failure");
  invoke.mockResolvedValue([{ ...native[0], latest: { ...native[0].latest!, outcome: null } }]);
  const view = renderDialog(vi.fn(), "/queue-malformed");
  try {
    await screen.findByText(/Native collection unavailable/);
    const queue = within(screen.getByRole("article", { name: "Task launch queue" }));
    expect(queue.getByText("Latest queue check").nextElementSibling).toHaveTextContent("failure");
    expect(queue.getByText("Latest queue check").nextElementSibling).toHaveTextContent(
      "owner frontend owner",
    );
    expect(queue.queryByText("success")).not.toBeInTheDocument();
  } finally {
    view.unmount();
    owner.dispose();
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
  expect(
    within(screen.getByRole("article", { name: "Artifact Drive backup" })).getByText(
      /all starts at least 5 min apart/,
    ),
  ).toBeInTheDocument();
  expect(invoke.mock.calls.every(([command]) => command === "get_scheduler_observations")).toBe(
    true,
  );
  view.unmount();
  await act(async () => {
    vi.advanceTimersByTime(20_000);
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});
