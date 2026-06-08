import { describe, it, expect } from "vitest";
import {
  agentBusy,
  agentIdle,
  fileEdited,
  piRpcSessionRegistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { cockpitDiffSelected, cockpitFollowLatestSet } from "../store/slices/sessionsSlice";
import {
  selectCockpitTaskPath,
  selectDesiredCockpitDiff,
} from "../store/selectors/cockpitSelectors";
import { createTestStore } from "./factories/store";
import type { RootState } from "../store/store";
import type { EnhancedStore } from "@reduxjs/toolkit";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createStore() {
  const store = createTestStore();
  // Set up live session context: session 1 is the live session
  store.dispatch(userLiveSessionChanged(1));
  return store;
}

/** Seed a turn with file edits into session 1, return the store. */
function seedTurns(
  store: EnhancedStore,
  files: Array<{ path: string; editCount: number }> = [{ path: "/a.ts", editCount: 1 }],
) {
  store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "work" }));
  for (const f of files) {
    for (let i = 0; i < f.editCount; i++) {
      store.dispatch(
        fileEdited({
          sessionId: 1,
          filePaths: [f.path],
          now: 1100 + i * 100,
          diffPayload: { before: `old ${i}`, after: `new ${i}` },
        }),
      );
    }
  }
  store.dispatch(agentIdle({ sessionId: 1, now: 2000 }));
  return store;
}

// ---------------------------------------------------------------------------
// selectCockpitTaskPath
// ---------------------------------------------------------------------------

describe("selectCockpitTaskPath", () => {
  it("prefers explicit Kanban session context over heuristic remembered task path", () => {
    const store = createStore();
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "kanban-task-workflow-1",
        context: {
          runId: "workflow-1",
          epicId: "E0007",
          taskId: "T190",
          taskSlug: "kanban-cockpit-status-context",
          taskPath: "/ws/epics/E0007-repohub-gui/T190-kanban-cockpit-status-context",
        },
      }),
    );
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: null,
      }),
    );
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: "/ws/epics/E0007-repohub-gui/T999-wrong" },
    });

    expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0007-repohub-gui/T190-kanban-cockpit-status-context",
    );
  });

  it("falls back to remembered task path for non-Kanban/manual Pi sessions", () => {
    const store = createStore();
    store.dispatch({
      type: "sessions/taskRemembered",
      payload: { sessionId: 1, taskPath: "/ws/epics/E0007-repohub-gui/T001-manual" },
    });

    expect(selectCockpitTaskPath(store.getState() as RootState)).toBe(
      "/ws/epics/E0007-repohub-gui/T001-manual",
    );
  });
});

// ---------------------------------------------------------------------------
// selectDesiredCockpitDiff (also covers private selectVisibleTurnsForLiveSession)
// ---------------------------------------------------------------------------

describe("selectDesiredCockpitDiff", () => {
  it("returns null when no turns", () => {
    const store = createStore();
    expect(selectDesiredCockpitDiff(store.getState() as RootState)).toBeNull();
  });

  it("auto-selects newest edited file when no current selection exists", () => {
    const store = seedTurns(createStore());
    const state = store.getState() as RootState;
    const newestTurn = state.harness.sessionActivity[1]?.turns[0];
    expect(newestTurn).toBeDefined();
    const result = selectDesiredCockpitDiff(state);
    expect(result).toEqual({ turnId: newestTurn!.turnId, path: "/a.ts" });
  });

  it("keeps current selection when selection is still valid", () => {
    const store = seedTurns(createStore());

    // Set current selection to what's actually valid
    const state = store.getState() as RootState;
    const turns = state.harness.sessionActivity[1]?.turns ?? [];
    const newestTurn = turns[0];
    expect(newestTurn).toBeDefined();
    const validSelection = { turnId: newestTurn.turnId, path: "/a.ts" };
    store.dispatch(cockpitDiffSelected({ sessionId: 1, selection: validSelection }));

    // The selector should return the current selection (it's still valid)
    const result = selectDesiredCockpitDiff(store.getState() as RootState);
    expect(result).toEqual(validSelection);
  });

  it("falls back to newest edited file when current selection is invalid (turn gone)", () => {
    const store = seedTurns(createStore());
    const state = store.getState() as RootState;
    const newestTurn = state.harness.sessionActivity[1]?.turns[0];
    expect(newestTurn).toBeDefined();

    store.dispatch(cockpitDiffSelected({ sessionId: 1, selection: { turnId: "gone", path: "x" } }));

    const result = selectDesiredCockpitDiff(store.getState() as RootState);
    expect(result).toEqual({ turnId: newestTurn!.turnId, path: "/a.ts" });
  });

  it("falls back to newest edited file when current selection file is gone", () => {
    const store = seedTurns(createStore());
    const state = store.getState() as RootState;
    const newestTurn = state.harness.sessionActivity[1]?.turns[0];
    expect(newestTurn).toBeDefined();

    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: { turnId: newestTurn!.turnId, path: "missing.ts" },
      }),
    );

    const result = selectDesiredCockpitDiff(store.getState() as RootState);
    expect(result).toEqual({ turnId: newestTurn!.turnId, path: "/a.ts" });
  });

  it("follows newest file when follow-latest is enabled", () => {
    const store = createStore();
    store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "first" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/old.ts"],
        now: 1100,
        diffPayload: { before: "old", after: "new" },
      }),
    );
    store.dispatch(agentIdle({ sessionId: 1, now: 1200 }));
    const oldTurn = (store.getState() as RootState).harness.sessionActivity[1]?.turns[0];
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: { turnId: oldTurn!.turnId, path: "/old.ts" },
      }),
    );

    store.dispatch(agentBusy({ sessionId: 1, now: 2000, note: "second" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/new.ts"],
        now: 2100,
        diffPayload: { before: "old", after: "new" },
      }),
    );

    const newestTurn = (store.getState() as RootState).harness.sessionActivity[1]?.turns[0];
    expect(selectDesiredCockpitDiff(store.getState() as RootState)).toEqual({
      turnId: newestTurn!.turnId,
      path: "/new.ts",
    });
  });

  it("keeps a manually pinned different file when follow-latest is disabled", () => {
    const store = createStore();
    store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "first" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/old.ts"],
        now: 1100,
        diffPayload: { before: "old", after: "new" },
      }),
    );
    store.dispatch(agentIdle({ sessionId: 1, now: 1200 }));
    const oldTurn = (store.getState() as RootState).harness.sessionActivity[1]?.turns[0];
    const oldSelection = { turnId: oldTurn!.turnId, path: "/old.ts" };
    store.dispatch(cockpitDiffSelected({ sessionId: 1, selection: oldSelection }));
    store.dispatch(cockpitFollowLatestSet({ sessionId: 1, enabled: false }));

    store.dispatch(agentBusy({ sessionId: 1, now: 2000, note: "second" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/new.ts"],
        now: 2100,
        diffPayload: { before: "old", after: "new" },
      }),
    );

    expect(selectDesiredCockpitDiff(store.getState() as RootState)).toEqual(oldSelection);
  });

  it("follows a manually pinned file when a newer diff for the same path arrives", () => {
    const store = createStore();
    store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "first" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/same.ts"],
        now: 1100,
        diffPayload: { before: "old", after: "new" },
      }),
    );
    store.dispatch(agentIdle({ sessionId: 1, now: 1200 }));
    const oldTurn = (store.getState() as RootState).harness.sessionActivity[1]?.turns[0];
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: { turnId: oldTurn!.turnId, path: "/same.ts" },
      }),
    );
    store.dispatch(cockpitFollowLatestSet({ sessionId: 1, enabled: false }));

    store.dispatch(agentBusy({ sessionId: 1, now: 2000, note: "second" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/same.ts"],
        now: 2100,
        diffPayload: { before: "new", after: "newer" },
      }),
    );
    const newestTurn = (store.getState() as RootState).harness.sessionActivity[1]?.turns[0];

    expect(selectDesiredCockpitDiff(store.getState() as RootState)).toEqual({
      turnId: newestTurn!.turnId,
      path: "/same.ts",
    });
  });
});
