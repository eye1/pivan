import { describe, it, expect } from "vitest";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  selectCockpitIsPlanning,
  selectCockpitTaskPath,
} from "../features/cockpit/state/cockpitSelectors";
import { createTestStore } from "./factories/store";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createStore() {
  const store = createTestStore();
  // Set up live session context: session 1 is the live session
  store.dispatch(userLiveSessionChanged(1));
  return store;
}

// ---------------------------------------------------------------------------
// selectCockpitTaskPath
// ---------------------------------------------------------------------------

describe("selectCockpitTaskPath", () => {
  it("prefers the current session assignment over stale Kanban launch context", () => {
    const store = createStore();
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "kanban-task-workflow-1",
        context: {
          runId: "workflow-1",
          epicId: "E0007",
          taskId: "T0190",
          taskSlug: "kanban-cockpit-status-context",
          taskPath: "/ws/epics/E0007-repohub-gui/T0190-kanban-cockpit-status-context",
        },
      }),
    );
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: "/ws/epics/E0007-repohub-gui/T0999-wrong" },
    });

    expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0007-repohub-gui/T0999-wrong",
    );
  });

  it("falls back to explicit Kanban context before the current session assignment is loaded", () => {
    const store = createStore();
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "kanban-task-workflow-1",
        context: {
          runId: "workflow-1",
          epicId: "E0007",
          taskId: "T0190",
          taskSlug: "kanban-cockpit-status-context",
          taskPath: "/ws/epics/E0007-repohub-gui/T0190-kanban-cockpit-status-context",
        },
      }),
    );

    expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0007-repohub-gui/T0190-kanban-cockpit-status-context",
    );
  });

  it("falls back to remembered task path for non-Kanban/manual Pi sessions", () => {
    const store = createStore();
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: "/ws/epics/E0007-repohub-gui/T0001-manual" },
    });

    expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0007-repohub-gui/T0001-manual",
    );
  });

  it("derives Planning only for an associated guided Create task session", () => {
    const store = createStore();
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "guided-create-task-20260710-150000Z",
        label: "Create task · feature · E0007",
      }),
    );
    expect(selectCockpitIsPlanning(store.getState() as RootState)).toBe(false);

    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: "/ws/epics/E0007-repohub-gui/T0553-guided" },
    });
    expect(selectCockpitIsPlanning(store.getState() as RootState)).toBe(true);

    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 2,
        rpcSessionId: "manual-session",
        label: "T0553 ordinary execution",
      }),
    );
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 2, taskPath: "/ws/epics/E0007-repohub-gui/T0553-guided" },
    });
    store.dispatch(userLiveSessionChanged(2));
    expect(selectCockpitIsPlanning(store.getState() as RootState)).toBe(false);
  });

  it("uses the selected live session's own task when multiple sessions are registered", () => {
    const store = createTestStore();
    store.dispatch(piRpcSessionRegistered(1));
    store.dispatch(piRpcSessionRegistered(2));
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: "/ws/epics/E0007-repohub-gui/T0001-first" },
    });
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 2, taskPath: "/ws/epics/E0007-repohub-gui/T0002-second" },
    });

    store.dispatch(userLiveSessionChanged(1));
    expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0007-repohub-gui/T0001-first",
    );

    store.dispatch(userLiveSessionChanged(2));
    expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0007-repohub-gui/T0002-second",
    );
  });
});

// ---------------------------------------------------------------------------
// selectCockpitSessionFiles / deriveDesiredCockpitDiff
// ---------------------------------------------------------------------------
