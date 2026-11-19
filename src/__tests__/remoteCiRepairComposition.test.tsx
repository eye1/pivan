import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRemoteCiRepair } from "../app/useRemoteCiRepair";
import { createRemoteCiRepair, type RemoteCiRepairResult } from "../services/remoteCiRepair";
import { scanCurrentWorkspace } from "../services/workspace";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import {
  renderHookWithProviders,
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
  return renderHookWithProviders(() => useRemoteCiRepair(), {
    preloadedState: {
      workspace: { ...workspaceSlice.getInitialState(), summary },
    },
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  started.mockResolvedValue(undefined);
  vi.mocked(createRemoteCiRepair).mockResolvedValue(published);
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(summary);
});

describe("protected repair composes with one ordinary Start owner", () => {
  it("uses the freshly published target's actual gates/key and normal acknowledged dispatcher", async () => {
    const { result } = hook();
    const outcome = await result.current(epicPath, "frozen-run", "create-and-start");
    expect(createRemoteCiRepair).toHaveBeenCalledExactlyOnceWith(
      epicPath,
      "frozen-run",
      "create-and-start",
    );
    expect(started).toHaveBeenCalledExactlyOnceWith({
      task,
      hitlGates: task.kanban!.hitlGates,
      repairStartKey: published.key,
      navigation: { stayInKanban: true },
    });
    expect(outcome.start.state).toBe("confirmed");
  });
  it("forwards only worker choices to normal Start, not the publication payload", async () => {
    const { result } = hook();
    const sessionOverrides = {
      model: { provider: "fixture", id: "repair" },
      thinkingLevel: "high",
    };
    await result.current(epicPath, "frozen-run", "create-and-start", () => true, sessionOverrides);
    expect(started).toHaveBeenCalledWith(expect.objectContaining({ sessionOverrides }));
    expect(createRemoteCiRepair).toHaveBeenCalledExactlyOnceWith(
      epicPath,
      "frozen-run",
      "create-and-start",
    );
  });
  it.each(["pending", "uncertain"] as const)(
    "%s publication cannot trigger normal Start",
    async (state) => {
      vi.mocked(createRemoteCiRepair).mockResolvedValue({
        ...published,
        publication: { state },
        start: { state: "not-requested" },
      });
      const { result } = hook();
      const outcome = await result.current(epicPath, "frozen-run", "create-and-start");
      expect(outcome.publication.state).toBe(state);
      expect(scanCurrentWorkspace).not.toHaveBeenCalled();
      expect(started).not.toHaveBeenCalled();
    },
  );
  it.each(["cancel", "unmount", "workspace"] as const)(
    "%s after publication retains task but suppresses dispatch",
    async (reason) => {
      const current = hook();
      const run = current.result.current;
      if (reason === "unmount") current.unmount();
      if (reason === "workspace")
        vi.mocked(scanCurrentWorkspace).mockResolvedValue(makeWorkspaceSummary({ root: "/other" }));
      const outcome = await run(
        epicPath,
        "frozen-run",
        "create-and-start",
        () => reason !== "cancel",
      );
      expect(outcome.taskPath).toBe(published.taskPath);
      expect(outcome.publication.state).toBe("published");
      expect(outcome.start.state).toBe("refused");
      expect(started).not.toHaveBeenCalled();
    },
  );
  it.each(["missing-target", "dispatcher-refusal"] as const)(
    "%s retains uncertainty without fallback or second Start",
    async (reason) => {
      if (reason === "missing-target")
        vi.mocked(scanCurrentWorkspace).mockResolvedValue(
          makeWorkspaceSummary({ root: "/ws", epics: [] }),
        );
      else started.mockRejectedValue(new Error("native admission refused"));
      const { result } = hook();
      const outcome = await result.current(epicPath, "frozen-run", "create-and-start");
      expect(outcome.taskPath).toBe(task.path);
      expect(outcome.start.state).toBe("uncertain");
      expect(started).toHaveBeenCalledTimes(reason === "missing-target" ? 0 : 1);
      expect(createRemoteCiRepair).toHaveBeenCalledTimes(1);
    },
  );
  it("foreign workspace destination refuses before publication", async () => {
    const { result } = hook();
    await expect(
      result.current("/other/epics/E0005-source", "frozen-run", "create-and-start"),
    ).rejects.toThrow("workspace changed");
    expect(createRemoteCiRepair).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
  });
});
