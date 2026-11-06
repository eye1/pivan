import { describe, it, expect } from "vitest";
import { deriveDesiredCockpitDiff } from "../features/cockpit/domain/diffSelection";
import {
  agentBusy,
  agentIdle,
  fileEdited,
  piRpcSessionRegistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { cockpitDiffSelected } from "../store/slices/sessionsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  selectCockpitIsPlanning,
  selectCockpitTaskPath,
  selectCockpitSessionFiles,
  selectCockpitCapturedFiles as selectCockpitSessionFilesIncludingHarness,
} from "../features/cockpit/state/cockpitSelectors";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/index";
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
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: null,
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

describe("selectCockpitSessionFiles", () => {
  it("groups same-file edits across the whole live Pi session", () => {
    const store = createStore();
    store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "first" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/same.ts"],
        now: 1100,
        diffPayload: { before: "a", after: "b" },
      }),
    );
    store.dispatch(agentIdle({ sessionId: 1, now: 1200 }));
    store.dispatch(agentBusy({ sessionId: 1, now: 2000, note: "second" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/other.ts"],
        now: 2050,
        diffPayload: { before: "x", after: "y" },
      }),
    );
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/same.ts"],
        now: 2100,
        diffPayload: { before: "b", after: "c" },
      }),
    );

    const files = selectCockpitSessionFilesIncludingHarness(store.getState() as RootState);
    expect(files.map((file) => file.path)).toEqual(["/same.ts", "/other.ts"]);
    expect(files[0].editCount).toBe(2);
    expect(files[0].edits.map((edit) => edit.before)).toEqual(["a", "b"]);
  });

  it("excludes primary repositories and harness paths by default", () => {
    const store = seedTurns(createStore(), [
      { path: "/ws/epics/E0007/T0001-test/checklist.md", editCount: 2 },
      { path: "/ws/repos/pivan-workspace/epics/E0007/T0001-test/checklist.md", editCount: 3 },
      { path: "/ws/repos/repohub-gui/src/App.tsx", editCount: 1 },
    ]);

    const files = selectCockpitSessionFiles(store.getState() as RootState);
    expect(files).toEqual([]);
  });

  it("retains every captured fact independently of the visible filters", () => {
    const store = seedTurns(createStore(), [
      { path: "/ws/epics/E0007/T0001-test/checklist.md", editCount: 2 },
      { path: "/ws/repos/pivan-workspace/epics/E0007/T0001-test/checklist.md", editCount: 3 },
      { path: "/ws/repos/repohub-gui/src/App.tsx", editCount: 1 },
    ]);

    const files = selectCockpitSessionFilesIncludingHarness(store.getState() as RootState);
    expect(files.map((file) => file.path)).toEqual([
      "/ws/repos/pivan-workspace/epics/E0007/T0001-test/checklist.md",
      "/ws/epics/E0007/T0001-test/checklist.md",
      "/ws/repos/repohub-gui/src/App.tsx",
    ]);
    expect(files.reduce((total, file) => total + file.editCount, 0)).toBe(6);
  });

  it("excludes primary clones even when their names look like harness artifacts", () => {
    const store = createStore();
    store.dispatch(
      workspaceLoaded(makeWorkspaceSummary({ root: "/ws", repositoriesRoot: "/app/repositories" })),
    );
    seedTurns(store, [
      { path: "/app/repositories/pivan/README.md", editCount: 1 },
      { path: "/app/repositories/pivan/epics/example/checklist.md", editCount: 1 },
      { path: "/ws/epics/E0007/T0001-test/plan.md", editCount: 2 },
    ]);

    const defaultPaths = selectCockpitSessionFiles(store.getState() as RootState).map(
      (file) => file.path,
    );
    expect(defaultPaths).toEqual([]);

    const includingHarnessPaths = selectCockpitSessionFilesIncludingHarness(
      store.getState() as RootState,
    ).map((file) => file.path);
    expect(includingHarnessPaths).toContain("/ws/epics/E0007/T0001-test/plan.md");
  });

  it("retains app-owned task worktree source paths with harness-like names", () => {
    const store = createStore();
    store.dispatch(
      workspaceLoaded(makeWorkspaceSummary({ root: "/ws", repositoriesRoot: "/app/repositories" })),
    );
    seedTurns(store, [
      { path: "/app/worktrees/pivan/t0827-cockpit-diff/epics/example/plan.md", editCount: 1 },
      { path: "/app/worktrees/pivan/t0827-cockpit-diff/trace.md", editCount: 1 },
      { path: "/ws/README.md", editCount: 1 },
    ]);

    const defaultPaths = selectCockpitSessionFiles(
      store.getState() as RootState,
      "/app/worktrees",
    ).map((file) => file.path);
    expect(defaultPaths).toEqual([
      "/app/worktrees/pivan/t0827-cockpit-diff/epics/example/plan.md",
      "/app/worktrees/pivan/t0827-cockpit-diff/trace.md",
    ]);

    const hiddenCount =
      selectCockpitSessionFilesIncludingHarness(store.getState() as RootState).length -
      defaultPaths.length;
    expect(hiddenCount).toBe(1);
  });
});

function desiredCockpitDiff(store: EnhancedStore) {
  const state = store.getState() as RootState;
  return deriveDesiredCockpitDiff(
    selectCockpitSessionFilesIncludingHarness(state),
    state.sessions.byId[1]?.cockpitDiffSelection ?? null,
  );
}

describe("deriveDesiredCockpitDiff", () => {
  it("returns null when no turns", () => {
    const store = createStore();
    expect(desiredCockpitDiff(store)).toBeNull();
  });

  it("auto-selects newest edited file when no current selection exists", () => {
    const store = seedTurns(createStore());
    const result = desiredCockpitDiff(store);
    expect(result).toEqual({ path: "/a.ts" });
  });

  it("keeps current selection when selection is still valid", () => {
    const store = seedTurns(createStore());

    // Set current selection to what's actually valid
    const validSelection = { path: "/a.ts" };
    store.dispatch(cockpitDiffSelected({ sessionId: 1, selection: validSelection }));

    // The selector helper should return the current selection (it's still valid)
    const result = desiredCockpitDiff(store);
    expect(result).toEqual(validSelection);
  });

  it("falls back to newest edited file when current selection is invalid", () => {
    const store = seedTurns(createStore());
    store.dispatch(cockpitDiffSelected({ sessionId: 1, selection: { path: "x" } }));

    const result = desiredCockpitDiff(store);
    expect(result).toEqual({ path: "/a.ts" });
  });

  it("falls back to newest edited file when current selection file is gone", () => {
    const store = seedTurns(createStore());
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: { path: "missing.ts" },
      }),
    );

    const result = desiredCockpitDiff(store);
    expect(result).toEqual({ path: "/a.ts" });
  });

  it("keeps an older selected file when another file receives a new edit", () => {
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
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: { path: "/old.ts" },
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

    expect(desiredCockpitDiff(store)).toEqual({ path: "/old.ts" });
  });

  it("keeps an explicit selection stable across turns", () => {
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
    const oldSelection = { path: "/old.ts" };
    store.dispatch(cockpitDiffSelected({ sessionId: 1, selection: oldSelection }));

    store.dispatch(agentBusy({ sessionId: 1, now: 2000, note: "second" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/new.ts"],
        now: 2100,
        diffPayload: { before: "old", after: "new" },
      }),
    );

    expect(desiredCockpitDiff(store)).toEqual(oldSelection);
  });

  it("keeps selected path while its live edit history updates", () => {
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
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: { path: "/same.ts" },
      }),
    );

    store.dispatch(agentBusy({ sessionId: 1, now: 2000, note: "second" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/same.ts"],
        now: 2100,
        diffPayload: { before: "new", after: "newer" },
      }),
    );

    expect(desiredCockpitDiff(store)).toEqual({ path: "/same.ts" });
    expect(
      selectCockpitSessionFilesIncludingHarness(store.getState())[0].edits.map(
        (edit) => edit.after,
      ),
    ).toEqual(["new", "newer"]);
  });
});
