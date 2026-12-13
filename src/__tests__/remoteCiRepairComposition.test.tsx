import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { useRemoteCiRepair } from "../app/useRemoteCiRepair";
import { RemoteCiRepairFailureDialog } from "../app/RemoteCiRepairFailureDialog";
import {
  createRemoteCiRepair,
  type ProtectedRepairRun,
  type RemoteCiRepairResult,
} from "../services/remoteCiRepair";
import { scanCurrentWorkspace } from "../services/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  createTestStore,
  renderHookWithProviders,
  renderWithProviders,
  makeWorkspaceSummary,
  makeEpicSummary,
  makeTaskSummary,
  makeKanbanMetadata,
} from "./test-utils";

const started = vi.hoisted(() => vi.fn());
vi.mock("../services/remoteCiRepair", () => ({ createRemoteCiRepair: vi.fn() }));
vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: vi.fn() }));
vi.mock("../features/kanban/state/kanbanThunks", async () => {
  const { createAsyncThunk } = await import("@reduxjs/toolkit");
  return {
    startKanbanSchedulerDispatcher: createAsyncThunk("test/repair-start", async (input: unknown) =>
      started(input),
    ),
  };
});
const epicPath = "/ws/epics/E0005-source";
const run: ProtectedRepairRun = {
  scope: "protected-run-v2",
  repository: "example/source",
  repositoryId: 9,
  runId: 42,
  attempt: 2,
  headSha: "a".repeat(40),
  branch: "main",
  event: "schedule",
  workflowId: 7,
  workflowPath: ".github/workflows/nightly.yaml",
  workflowName: "Nightly",
};
const task = makeTaskSummary({
  id: "T0999",
  path: `${epicPath}/T0999-repair`,
  kanban: makeKanbanMetadata({
    hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: false },
  }),
});
const summary = makeWorkspaceSummary({
  root: "/ws",
  epics: [makeEpicSummary({ path: epicPath, tasks: [task] })],
});
const published: RemoteCiRepairResult = {
  key: "a".repeat(64),
  taskPath: task.path,
  taskId: task.id,
  publication: { state: "published" },
  start: { state: "authorized" },
  replayed: false,
  nextAction: "Inspect exact task/session",
};
function hook() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(summary));
  const hook = renderHookWithProviders(() => useRemoteCiRepair(), { store });
  return {
    ...hook,
    store,
    repair: () => hook.result.current.onRepair(epicPath, run, "frozen-run"),
  };
}
const failureDialog = () => screen.getByRole("dialog", { name: "Could not start CI repair" });
beforeEach(() => {
  vi.clearAllMocks();
  started.mockResolvedValue(undefined);
  vi.mocked(createRemoteCiRepair).mockResolvedValue(published);
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(summary);
});

describe("protected repair composes with one ordinary Start owner", () => {
  it("keeps one job while publishing and uses the fresh task's gates and exact start key", async () => {
    let publish!: (value: RemoteCiRepairResult) => void;
    vi.mocked(createRemoteCiRepair).mockReturnValueOnce(
      new Promise((resolve) => {
        publish = resolve;
      }),
    );
    const { repair, result, store } = hook();
    let finished!: Promise<void>;
    act(() => {
      finished = repair();
    });
    expect(result.current.isRepairRunning(run)).toBe(true);
    expect(result.current.isRepairRunning({ ...run, attempt: run.attempt + 1 })).toBe(false);
    const jobs = store.getState().backgroundTaskJobs.jobs;
    expect(jobs).toMatchObject([{ kind: "repair", label: "Creating CI repair · example/source" }]);
    await act(async () =>
      result.current.onRepair(`${epicPath}-other`, run, "different-inspection-token"),
    );
    expect(createRemoteCiRepair).toHaveBeenCalledExactlyOnceWith(
      epicPath,
      "frozen-run",
      "create-and-start",
    );
    await act(async () => {
      publish(published);
      await finished;
    });
    expect(started).toHaveBeenCalledExactlyOnceWith({
      task,
      hitlGates: task.kanban!.hitlGates,
      repairStartKey: published.key,
      backgroundRepairJobId: jobs[0].id,
      navigation: { stayInKanban: true },
    });
    expect(store.getState().backgroundTaskJobs).toEqual({ jobs: [], repairFailure: null });
    expect(result.current.isRepairRunning(run)).toBe(false);
  });

  it("forwards worker choices to normal Start, not to publication", async () => {
    const { result } = hook();
    const sessionOverrides = {
      model: { provider: "fixture", id: "repair" },
      thinkingLevel: "high",
    };
    await act(async () => result.current.onRepair(epicPath, run, "frozen-run", sessionOverrides));
    expect(started).toHaveBeenCalledWith(expect.objectContaining({ sessionOverrides }));
    expect(createRemoteCiRepair).toHaveBeenCalledExactlyOnceWith(
      epicPath,
      "frozen-run",
      "create-and-start",
    );
  });

  it("explains a no-effect refusal and lets the next Repair gesture reach Start", async () => {
    vi.mocked(createRemoteCiRepair).mockResolvedValueOnce({
      ...published,
      taskId: null,
      taskPath: null,
      publication: { state: "uncertain" },
      start: { state: "refused", message: `Git index is locked ${"x".repeat(220)}\nMore detail` },
      retryable: true,
    });
    const { repair, result, store } = hook();
    renderWithProviders(<RemoteCiRepairFailureDialog />, { store });
    await act(repair);
    const dialog = within(failureDialog());
    const message = dialog.getByRole("region");
    expect(message).toHaveTextContent(
      "No repair task was created. Click Repair again once the cause is resolved.",
    );
    expect(message).toHaveTextContent(`Reason: Git index is locked ${"x".repeat(179)}…`);
    expect(message).not.toHaveTextContent(/Request|uncertain|More detail/);
    expect(dialog.getAllByRole("button")).toHaveLength(1);
    expect(started).not.toHaveBeenCalled();
    expect(result.current.isRepairRunning(run)).toBe(false);
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await act(repair);
    expect(createRemoteCiRepair).toHaveBeenCalledTimes(2);
    expect(started).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["pending", "uncertain"] as const)(
    "shows the exact %s publication without a retry action",
    async (state) => {
      vi.mocked(createRemoteCiRepair).mockResolvedValue({
        ...published,
        taskId: null,
        taskPath: null,
        publication: { state },
        start: { state: "not-requested" },
        nextAction: "Reconcile the exact request; never blindly retry.",
      });
      const { repair, store } = hook();
      renderWithProviders(<RemoteCiRepairFailureDialog />, { store });
      await act(repair);
      expect(failureDialog()).toHaveTextContent(
        `Request ${published.key} · ${state} · not-requested: Reconcile the exact request; never blindly retry.`,
      );
      expect(within(failureDialog()).getAllByRole("button")).toHaveLength(1);
      fireEvent.click(within(failureDialog()).getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(store.getState().backgroundTaskJobs).toEqual({ jobs: [], repairFailure: null });
      expect(scanCurrentWorkspace).not.toHaveBeenCalled();
      expect(started).not.toHaveBeenCalled();
    },
  );

  it.each(["unmount", "workspace"] as const)(
    "%s during publication retains the task and refuses Start",
    async (reason) => {
      let publish!: (value: RemoteCiRepairResult) => void;
      vi.mocked(createRemoteCiRepair).mockReturnValueOnce(
        new Promise((resolve) => {
          publish = resolve;
        }),
      );
      const { repair, unmount, store } = hook();
      renderWithProviders(<RemoteCiRepairFailureDialog />, { store });
      let finished!: Promise<void>;
      act(() => {
        finished = repair();
      });
      if (reason === "unmount") unmount();
      else act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" }))));
      await act(async () => {
        publish(published);
        await finished;
      });
      if (reason === "workspace") {
        expect(screen.queryByRole("dialog")).toBeNull();
        act(() => store.dispatch(workspaceLoaded(summary)));
      }
      expect(failureDialog()).toHaveTextContent(
        "T0999 · published · refused: Created task retained",
      );
      expect(store.getState().backgroundTaskJobs.jobs).toEqual([]);
      expect(started).not.toHaveBeenCalled();
    },
  );

  it.each(["missing-target", "dispatcher-refusal", "publication-error", "native-refusal"] as const)(
    "%s surfaces app-wide without another attempt",
    async (reason) => {
      if (reason === "missing-target")
        vi.mocked(scanCurrentWorkspace).mockResolvedValue(
          makeWorkspaceSummary({ root: "/ws", epics: [] }),
        );
      if (reason === "dispatcher-refusal")
        started.mockRejectedValue(new Error("native admission refused"));
      if (reason === "publication-error")
        vi.mocked(createRemoteCiRepair).mockRejectedValue(new Error("Publication unavailable"));
      if (reason === "native-refusal")
        vi.mocked(createRemoteCiRepair).mockResolvedValue({
          ...published,
          start: { state: "refused", message: "Current attempt 3 is running; task retained." },
        });
      const { repair, store } = hook();
      renderWithProviders(<RemoteCiRepairFailureDialog />, { store });
      await act(repair);
      if (reason === "publication-error")
        expect(failureDialog()).toHaveTextContent("Publication unavailable");
      else if (reason === "native-refusal")
        expect(failureDialog()).toHaveTextContent(
          "T0999 · published · refused: Current attempt 3 is running; task retained.",
        );
      else {
        expect(failureDialog()).toHaveTextContent("T0999 · published · uncertain:");
        expect(failureDialog()).toHaveTextContent("never blindly retry");
      }
      expect(started).toHaveBeenCalledTimes(reason === "dispatcher-refusal" ? 1 : 0);
      expect(createRemoteCiRepair).toHaveBeenCalledTimes(1);
      expect(store.getState().backgroundTaskJobs.jobs).toEqual([]);
    },
  );

  it("refuses a foreign workspace destination before publication", async () => {
    const { result, store } = hook();
    renderWithProviders(<RemoteCiRepairFailureDialog />, { store });
    await act(async () => result.current.onRepair("/other/epics/E0005-source", run, "frozen-run"));
    expect(failureDialog()).toHaveTextContent("Repair workspace changed. No task was created.");
    expect(createRemoteCiRepair).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });
});
