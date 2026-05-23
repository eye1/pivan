import { beforeEach, describe, expect, it } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { selectionSlice } from "../store/slices/selectionSlice";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { openTaskByPath } from "../store/thunks/selectionThunks";
import { makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";

function createStore() {
  return configureStore({
    reducer: {
      selection: selectionSlice.reducer,
      workspace: workspaceSlice.reducer,
    },
  });
}

describe("selectionThunks — openTaskByPath", () => {
  beforeEach(() => {
    // no mocks needed; keep hook for consistency with other thunk suites
  });

  it("returns early when workspace summary is missing", async () => {
    const store = createStore();

    await store.dispatch(openTaskByPath({ taskPath: "/ws/epics/E0007/T112" }));

    const state = store.getState() as RootState;
    expect(state.selection).toEqual({ epicId: null, taskPath: null, browsedPath: null });
  });

  it("opens the matching task with its containing epic id", async () => {
    const store = createStore();
    store.dispatch(
      workspaceLoaded(
        makeWorkspaceSummary({
          epics: [
            {
              id: "E0007",
              slug: "repohub-gui",
              path: "/ws/epics/E0007-repohub-gui",
              statusText: "In progress",
              tasks: [
                {
                  id: "T112",
                  slug: "coverage-expansion-tests",
                  path: "/ws/epics/E0007-repohub-gui/T112-coverage-expansion-tests",
                  hasChecklist: true,
                  latestVersion: "v1",
                  statusText: "In progress",
                  progressText: "35%",
                  progressPercent: 35,
                  lock: null,
                },
              ],
            },
          ],
        }),
      ),
    );

    await store.dispatch(
      openTaskByPath({ taskPath: "/ws/epics/E0007-repohub-gui/T112-coverage-expansion-tests" }),
    );

    const state = store.getState() as RootState;
    expect(state.selection).toEqual({
      epicId: "E0007",
      taskPath: "/ws/epics/E0007-repohub-gui/T112-coverage-expansion-tests",
      browsedPath: "/ws/epics/E0007-repohub-gui/T112-coverage-expansion-tests",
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
