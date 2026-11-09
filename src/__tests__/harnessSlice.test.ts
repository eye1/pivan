import { describe, it, expect } from "vitest";
import {
  harnessSlice,
  agentBusy,
  agentIdle,
  fileEditing,
  fileEdited,
  taskActivated,
  sessionActivityLoaded,
  harnessSessionEnded,
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
} from "../store/slices/harnessSlice";

type HarnessState = ReturnType<typeof harnessSlice.reducer>;

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

const emptyState: HarnessState = {
  sessionStatuses: {},
  sessionActivity: {},
  liveCockpitSessionId: null,
  piRpcSessionIds: [],
  piRpcSessionIdByCockpitId: {},
  piRpcSessionLabelByCockpitId: {},
  piRpcSessionLaunchIdentityByCockpitId: {},
  piRpcSessionContextByCockpitId: {},
};

function reduce(
  state: HarnessState,
  ...actions: ReturnType<(typeof harnessSlice.actions)[keyof typeof harnessSlice.actions]>[]
): HarnessState {
  return actions.reduce((s, a) => harnessSlice.reducer(s, a), state);
}

// ---------------------------------------------------------------------------

describe("harnessSlice — session lifecycle", () => {
  it("keeps transient creator launch identity through same-session registration, not cockpit ID reuse or close", () => {
    const register = (rpcSessionId: string) =>
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId,
        label: "Create task · general task",
      });
    const state = reduce(
      emptyState,
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "creator",
        label: "Create task · general task",
        launchIdentity: { role: "creator", epicId: "E0005" },
      }),
    );
    expect(reduce(state, register("creator")).piRpcSessionLaunchIdentityByCockpitId[1]).toEqual({
      role: "creator",
      epicId: "E0005",
    });
    expect(
      reduce(state, register("unknown")).piRpcSessionLaunchIdentityByCockpitId[1],
    ).toBeUndefined();
    expect(
      reduce(state, piRpcSessionUnregistered(1)).piRpcSessionLaunchIdentityByCockpitId[1],
    ).toBeUndefined();
  });
  it("sessionEnded removes session status and activity", () => {
    const state = reduce(emptyState, agentBusy({ sessionId: 1, now: 1000, note: "work" }));
    expect(state.sessionStatuses[1]).toBe("busy");
    expect(state.sessionActivity[1]).toBeDefined();

    const endState = reduce(state, harnessSessionEnded({ sessionId: 1 }));
    expect(endState.sessionStatuses[1]).toBeUndefined();
    expect(endState.sessionActivity[1]).toBeUndefined();
  });

  it("sessionEnded for non-existent session is a no-op", () => {
    const endState = reduce(emptyState, harnessSessionEnded({ sessionId: 99 }));
    expect(endState.sessionStatuses).toEqual({});
    expect(endState.sessionActivity).toEqual({});
  });
});

describe("harnessSlice — agent status", () => {
  it("agentBusy sets status and creates turn", () => {
    const state = reduce(emptyState, agentBusy({ sessionId: 1, now: 1000, note: "fix bug" }));
    expect(state.sessionStatuses[1]).toBe("busy");
    const activity = state.sessionActivity[1];
    expect(activity.currentTurnId).toBeTruthy();
    expect(activity.turns).toHaveLength(1);
    expect(activity.turns[0].promptPreview).toBe("fix bug");
    expect(activity.turns[0].status).toBe("in_progress");
  });

  it("agentBusy with empty note still creates turn with null promptPreview", () => {
    const state = reduce(emptyState, agentBusy({ sessionId: 1, now: 1000, note: "  " }));
    expect(state.sessionActivity[1].turns[0].promptPreview).toBeNull();
  });

  it("agentIdle sets status and closes current turn", () => {
    let state = reduce(emptyState, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(state, agentIdle({ sessionId: 1, now: 2000 }));
    expect(state.sessionStatuses[1]).toBe("idle");
    expect(state.sessionActivity[1].currentTurnId).toBeNull();
    expect(state.sessionActivity[1].turns[0].status).toBe("complete");
    expect(state.sessionActivity[1].turns[0].endedTs).toBe(2000);
  });

  it("agentIdle without prior activity still sets status to idle", () => {
    const state = reduce(emptyState, agentIdle({ sessionId: 1, now: 1000 }));
    expect(state.sessionStatuses[1]).toBe("idle");
    expect(state.sessionActivity[1]).toBeDefined();
  });

  it("multiple agent status transitions in sequence", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    expect(state.sessionStatuses[1]).toBe("busy");
    state = reduce(state, agentIdle({ sessionId: 1, now: 2000 }));
    expect(state.sessionStatuses[1]).toBe("idle");
  });
});

describe("harnessSlice — file editing", () => {
  it("fileEditing sets editingNowPath", () => {
    const state = reduce(emptyState, fileEditing({ sessionId: 1, path: "/ws/test.md" }));
    expect(state.sessionActivity[1].editingNowPath).toBe("/ws/test.md");
  });

  it("fileEditing without prior activity creates empty activity", () => {
    const state = reduce(emptyState, fileEditing({ sessionId: 1, path: "/ws/test.md" }));
    expect(state.sessionActivity[1]).toBeDefined();
    expect(state.sessionActivity[1].editingNowPath).toBe("/ws/test.md");
  });

  it("fileEdited adds file to current turn", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(
      state,
      fileEdited({
        sessionId: 1,
        filePaths: ["/ws/a.ts"],
        now: 1500,
        diffPayload: { before: "old", after: "new" },
      }),
    );
    const files = state.sessionActivity[1].turns[0].files;
    expect(files["/ws/a.ts"]).toBeDefined();
    expect(files["/ws/a.ts"].edits).toHaveLength(1);
    expect(files["/ws/a.ts"].edits[0].before).toBe("old");
    expect(files["/ws/a.ts"].edits[0].after).toBe("new");
  });

  it("fileEdited without diffPayload records edit without before/after", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(state, fileEdited({ sessionId: 1, filePaths: ["/ws/b.ts"], now: 1500 }));
    const edits = state.sessionActivity[1].turns[0].files["/ws/b.ts"].edits;
    expect(edits).toHaveLength(0);
  });
});

describe("harnessSlice — task activated preserves diff history", () => {
  it("loads resumed session activity for a cockpit session", () => {
    const activity = {
      editingNowPath: null,
      currentTurnId: null,
      turns: [
        {
          turnId: "resume-turn-1",
          cockpitSessionId: 1,
          startedTs: 1000,
          endedTs: 1001,
          status: "complete" as const,
          promptPreview: "resume",
          files: {},
        },
      ],
    };

    const state = reduce(emptyState, sessionActivityLoaded({ sessionId: 1, activity }));

    expect(state.sessionActivity[1]).toEqual(activity);
  });

  it("taskActivated keeps turns for the session and clears only transient editing state", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(state, fileEditing({ sessionId: 1, path: "/ws/a.ts" }));
    state = reduce(state, fileEdited({ sessionId: 1, filePaths: ["/ws/a.ts"], now: 1100 }));
    expect(state.sessionActivity[1].turns.length).toBeGreaterThan(0);

    state = reduce(state, taskActivated({ sessionId: 1 }));
    expect(state.sessionActivity[1].turns).toHaveLength(1);
    expect(state.sessionActivity[1].currentTurnId).not.toBeNull();
    expect(state.sessionActivity[1].editingNowPath).toBeNull();
  });
});

describe("harnessSlice — session ID management", () => {
  it("liveSessionChanged updates live cockpit session ID", () => {
    const state = reduce(emptyState, userLiveSessionChanged(3));
    expect(state.liveCockpitSessionId).toBe(3);
  });

  it("registers and unregisters Pi RPC cockpit session IDs", () => {
    let state = reduce(
      emptyState,
      piRpcSessionRegistered({
        cockpitSessionId: 3,
        rpcSessionId: "sid-3",
        label: "T0183 kanban-pi-session-tab-task-naming",
        context: {
          runId: "workflow-20260608-123603",
          epicId: "E0007",
          taskId: "T0183",
          taskSlug: "kanban-pi-session-tab-task-naming",
          taskPath: "/ws/epics/E0007-repohub-gui/T0183-kanban-pi-session-tab-task-naming",
        },
      }),
    );
    expect(state.piRpcSessionIds).toEqual([3]);
    expect(state.piRpcSessionIdByCockpitId[3]).toBe("sid-3");
    expect(state.piRpcSessionLabelByCockpitId[3]).toBe("T0183 kanban-pi-session-tab-task-naming");
    expect(state.piRpcSessionContextByCockpitId[3]).toEqual({
      cockpitSessionId: 3,
      rpcSessionId: "sid-3",
      runId: "workflow-20260608-123603",
      epicId: "E0007",
      taskId: "T0183",
      taskSlug: "kanban-pi-session-tab-task-naming",
      taskPath: "/ws/epics/E0007-repohub-gui/T0183-kanban-pi-session-tab-task-naming",
    });

    state = reduce(state, userLiveSessionChanged(3));
    state = reduce(state, piRpcSessionUnregistered(3));
    expect(state.piRpcSessionIds).toEqual([]);
    expect(state.piRpcSessionIdByCockpitId[3]).toBeUndefined();
    expect(state.piRpcSessionLabelByCockpitId[3]).toBeUndefined();
    expect(state.piRpcSessionContextByCockpitId[3]).toBeUndefined();
    expect(state.liveCockpitSessionId).toBeNull();
  });
});

describe("harnessSlice — multi-session isolation", () => {
  it("statuses in one session do not affect another", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(state, agentIdle({ sessionId: 2, now: 1000 }));
    expect(state.sessionStatuses[1]).toBe("busy");
    expect(state.sessionStatuses[2]).toBe("idle");
    state = reduce(state, agentIdle({ sessionId: 1, now: 2000 }));
    expect(state.sessionStatuses[1]).toBe("idle");
    expect(state.sessionStatuses[2]).toBe("idle");
  });

  it("sessionEnded for one session does not clear another", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(state, agentBusy({ sessionId: 2, now: 1000 }));
    state = reduce(state, harnessSessionEnded({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBeUndefined();
    expect(state.sessionStatuses[2]).toBe("busy");
  });
});
