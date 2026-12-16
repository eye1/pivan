import { expect, it, vi } from "vitest";
import { act, fireEvent, screen, within } from "@testing-library/react";
import { useRemoteCiRepair } from "../app/useRemoteCiRepair";
import { RemoteCiRepairFailureDialog } from "../app/RemoteCiRepairFailureDialog";
import { createRemoteCiRepair, type RemoteCiRepairResult } from "../services/remoteCiRepair";
import { scanCurrentWorkspace } from "../services/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { backgroundTaskJobActions } from "../features/kanban/state/backgroundTaskJobsSlice";
import {
  createTestStore,
  renderHookWithProviders,
  renderWithProviders,
  makeWorkspaceSummary,
  makeEpicSummary,
  makeTaskSummary,
  makeKanbanMetadata,
} from "./test-utils";
import { repairRun as run } from "./factories/remoteCiRepair";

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

it("binds the running marker and sends fresh gates, key and overrides to one normal Start", async () => {
  const path = `${epicPath}/T0999-repair`;
  const task = makeTaskSummary({
    id: "T0999",
    path,
    kanban: makeKanbanMetadata({
      hitlGates: { qaManualSmoke: true, reviewPr: true, deployRelease: false },
    }),
  });
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(
    makeWorkspaceSummary({
      root: "/ws",
      epics: [makeEpicSummary({ path: epicPath, tasks: [task] })],
    }),
  );
  const published: RemoteCiRepairResult = {
    key: "a".repeat(64),
    taskPath: path,
    taskId: task.id,
    publication: { state: "published" },
    start: { state: "authorized" },
    replayed: false,
    nextAction: "Inspect exact task/session",
  };
  let publish!: (value: RemoteCiRepairResult) => void;
  vi.mocked(createRemoteCiRepair).mockReturnValueOnce(
    new Promise((resolve) => {
      publish = resolve;
    }),
  );
  const { result } = renderHookWithProviders(useRemoteCiRepair, { store });
  const sessionOverrides = { model: { provider: "fixture", id: "repair" }, thinkingLevel: "high" };
  let finished!: Promise<void>;
  act(() => {
    finished = result.current.onRepair(epicPath, run, "frozen-run", sessionOverrides);
  });
  expect(result.current.isRepairRunning(run)).toBe(true);
  expect(result.current.isRepairRunning({ ...run, attempt: run.attempt + 1 })).toBe(false);
  const [job] = store.getState().backgroundTaskJobs.jobs;
  expect(job).toMatchObject({ kind: "repair", label: "Creating CI repair · example/source" });
  expect(createRemoteCiRepair).toHaveBeenCalledExactlyOnceWith(
    epicPath,
    "frozen-run",
    "create-and-start",
  );
  await act(async () => {
    publish(published);
    await finished;
  });
  expect(scanCurrentWorkspace).toHaveBeenCalledExactlyOnceWith([path]);
  expect(started).toHaveBeenCalledExactlyOnceWith({
    task,
    hitlGates: task.kanban!.hitlGates,
    repairStartKey: published.key,
    backgroundRepairJobId: job.id,
    navigation: { stayInKanban: true },
    sessionOverrides,
  });
  expect(result.current.isRepairRunning(run)).toBe(false);
});

it("shows only a Close action for the current workspace's unconfirmed repair", () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other" })));
  store.dispatch(
    backgroundTaskJobActions.repairFailed({
      workspaceRoot: "/ws",
      title: "Could not start CI repair",
      message: "Inspect the retained task.",
    }),
  );
  renderWithProviders(<RemoteCiRepairFailureDialog />, { store });
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" }))));
  const dialog = within(screen.getByRole("dialog", { name: "Could not start CI repair" }));
  expect(dialog.getByRole("region")).toHaveTextContent("Inspect the retained task.");
  expect(dialog.getAllByRole("button")).toHaveLength(1);
  fireEvent.click(dialog.getByRole("button", { name: "Close" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});
