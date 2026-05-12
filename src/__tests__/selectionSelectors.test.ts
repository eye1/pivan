import { describe, it, expect } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { selectionSlice } from "../store/slices/selectionSlice";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { makeWorkspaceSummary } from "./factories";
import {
  selectSelectedEpicId,
  selectSelectedTaskPath,
  selectBrowsedTaskPath,
  selectHighlightedTaskPath,
} from "../store/selectors/selectionSelectors";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createStore() {
  return configureStore({
    reducer: {
      selection: selectionSlice.reducer,
      workspace: workspaceSlice.reducer,
    },
  });
}

const WS = makeWorkspaceSummary({
  epics: [
    {
      id: "E0001",
      slug: "test-epic",
      path: "/ws/epics/E0001-test-epic",
      statusText: "In progress",
      tasks: [
        {
          id: "T001",
          slug: "test-task",
          path: "/ws/epics/E0001-test-epic/T001-test-task",
          hasChecklist: true,
          latestVersion: "v1",
          statusText: "In progress",
          progressText: "60%",
          progressPercent: 60,
          lock: null,
        },
      ],
    },
  ],
});

// ---------------------------------------------------------------------------
// T056 B2 — Validating selectors
// ---------------------------------------------------------------------------

describe("selectionSelectors — validating (T056 B2)", () => {
  it("selectSelectedEpicId returns epic when it exists in workspace", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: "/ws/epics/E0001-test-epic/T001-test-task" },
    });

    expect(selectSelectedEpicId(store.getState() as RootState)).toBe("E0001");
  });

  it("selectSelectedEpicId returns null when epic not in workspace", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    // Set a stale epic ID that doesn't exist in the workspace
    store.dispatch({ type: "selection/epicSelected", payload: "E0999" });

    expect(selectSelectedEpicId(store.getState() as RootState)).toBeNull();
  });

  it("selectSelectedTaskPath returns task path when it exists in workspace", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: "/ws/epics/E0001-test-epic/T001-test-task" },
    });

    expect(selectSelectedTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0001-test-epic/T001-test-task",
    );
  });

  it("selectSelectedTaskPath returns null when task not in workspace", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    // Set a stale task path that doesn't exist
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: "/ws/epics/E0001-test-epic/T999-ghost" },
    });

    expect(selectSelectedTaskPath(store.getState() as RootState)).toBeNull();
  });

  it("selectSelectedTaskPath returns null when workspace not loaded", () => {
    const store = createStore();
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: "/ws/epics/E0001-test-epic/T001-test-task" },
    });

    expect(selectSelectedTaskPath(store.getState() as RootState)).toBeNull();
  });

  it("selectBrowsedTaskPath returns null when stale", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    store.dispatch({
      type: "selection/taskBrowsed",
      payload: "/ws/epics/E0001-test-epic/T999-ghost",
    });

    expect(selectBrowsedTaskPath(store.getState() as RootState)).toBeNull();
  });

  it("selectHighlightedTaskPath falls back to selected when browsed is stale", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: "/ws/epics/E0001-test-epic/T001-test-task" },
    });
    store.dispatch({
      type: "selection/taskBrowsed",
      payload: "/ws/epics/E0001-test-epic/T999-ghost",
    });

    // Browsed is stale → null; falls back to selected task path
    expect(selectHighlightedTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0001-test-epic/T001-test-task",
    );
  });

  it("selectHighlightedTaskPath returns browsed when valid", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(WS));
    store.dispatch({
      type: "selection/taskOpened",
      payload: { epicId: "E0001", taskPath: "/ws/epics/E0001-test-epic/T001-test-task" },
    });
    // Browsing the same valid task
    store.dispatch({
      type: "selection/taskBrowsed",
      payload: "/ws/epics/E0001-test-epic/T001-test-task",
    });

    expect(selectHighlightedTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0001-test-epic/T001-test-task",
    );
  });
});
