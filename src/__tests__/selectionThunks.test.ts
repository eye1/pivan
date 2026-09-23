import { beforeEach, describe, expect, it } from "vitest";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { openTaskByPath } from "../features/workspace/state/selectionThunks";
import {
  createTestStore,
  makePivanTask,
  makePivanWorkspaceWithTasks,
  makeWorkspaceSummary,
} from "./factories/index";
import type { RootState } from "../store/store";

function createStore() {
  return createTestStore();
}

describe("selectionThunks — openTaskByPath", () => {
  beforeEach(() => {
    // no mocks needed; keep hook for consistency with other thunk suites
  });

  it("returns early when workspace summary is missing", async () => {
    const store = createStore();

    await store.dispatch(openTaskByPath({ taskPath: "/ws/epics/E0007/T0112" }));

    const state = store.getState() as RootState;
    expect(state.selection).toEqual({ epicId: null, taskPath: null, browsedPath: null });
  });

  it("opens the matching task with its containing epic id", async () => {
    const store = createStore();
    store.dispatch(
      workspaceLoaded(
        makePivanWorkspaceWithTasks(
          [
            makePivanTask({
              id: "T0112",
              slug: "coverage-expansion-tests",
              statusText: "In progress",
              progressText: "35%",
              progressPercent: 35,
            }),
          ],
          { epicOverrides: { statusText: "In progress" } },
        ),
      ),
    );

    await store.dispatch(
      openTaskByPath({ taskPath: "/ws/epics/E0007-repohub-gui/T0112-coverage-expansion-tests" }),
    );

    const state = store.getState() as RootState;
    expect(state.selection).toEqual({
      epicId: "E0007",
      taskPath: "/ws/epics/E0007-repohub-gui/T0112-coverage-expansion-tests",
      browsedPath: "/ws/epics/E0007-repohub-gui/T0112-coverage-expansion-tests",
    });
  });

  it("falls back to an empty epic id when the task path is not found", async () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ epics: [] })));

    await store.dispatch(openTaskByPath({ taskPath: "/ws/missing-task" }));

    const state = store.getState() as RootState;
    expect(state.selection).toEqual({
      epicId: "",
      taskPath: "/ws/missing-task",
      browsedPath: "/ws/missing-task",
    });
  });
});
