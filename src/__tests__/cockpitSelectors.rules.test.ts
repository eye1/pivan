import { describe, it, expect } from "vitest";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import {
  selectCockpitCreateRequest,
  selectCockpitIsPlanning,
  selectCockpitKanbanCard,
  selectCockpitTaskEntry,
  selectCockpitTaskPath,
} from "../features/cockpit/state/cockpitSelectors";
import { createTestStore } from "./factories/store";
import type { RootState } from "../store/store";
import {
  sessionActivityIdentityChanged,
  sessionConnecting,
} from "../features/session-interaction/state/piRpcSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";

function createStore() {
  const store = createTestStore();
  store.dispatch(userLiveSessionChanged(1));
  return store;
}

describe("creator intake", () => {
  it.each(["other", "epic", "task", "creator"] as const)(
    "does not infer intake for a %s session from a Create-like label",
    (role) => {
      const store = createStore();
      store.dispatch(
        piRpcSessionRegistered({
          cockpitSessionId: 1,
          rpcSessionId: "resumed-or-other",
          label: "Create task · general task",
          launchIdentity: { role },
        }),
      );
      expect(selectCockpitCreateRequest(store.getState())).toBeNull();
    },
  );

  it("rejects an intake from a stale activity identity generation", () => {
    const store = createStore();
    const rpcSessionId = "creator";
    store.dispatch(sessionConnecting(rpcSessionId));
    const createIntake = {
      taskTypeLabel: "Custom template",
      idea: "Draft",
      activityIdentityGeneration: 1,
    };
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId,
        launchIdentity: { role: "creator", createIntake },
      }),
    );
    expect(selectCockpitCreateRequest(store.getState())).toEqual({
      sessionId: 1,
      intake: createIntake,
    });
    store.dispatch(sessionActivityIdentityChanged(rpcSessionId));
    expect(selectCockpitCreateRequest(store.getState())).toBeNull();
  });
});

describe("selectCockpitTaskPath", () => {
  it("prefers the current session assignment over stale Kanban launch context", () => {
    const original = makeTaskSummary({ id: "T0190", path: "/ws/epics/E0005-pivan/T0190-original" });
    const assigned = makeTaskSummary({ id: "T0999", path: "/ws/epics/E0005-pivan/T0999-assigned" });
    const store = createTestStore({
      workspace: {
        ...createTestStore().getState().workspace,
        summary: makePivanWorkspaceWithTasks([original, assigned]),
      },
    });
    store.dispatch(userLiveSessionChanged(1));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "kanban-task-workflow-1",
        context: {
          runId: "workflow-1",
          epicId: "E0005",
          taskId: original.id,
          taskSlug: original.slug,
          taskPath: original.path,
        },
      }),
    );
    expect(selectCockpitTaskEntry(store.getState())?.task.path).toBe(original.path);
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: assigned.path }));
    expect(selectCockpitTaskPath(store.getState())).toBe(assigned.path);
    expect(selectCockpitTaskEntry(store.getState())?.task.path).toBe(assigned.path);
    expect(selectCockpitKanbanCard(store.getState())?.task.path).toBe(assigned.path);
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
