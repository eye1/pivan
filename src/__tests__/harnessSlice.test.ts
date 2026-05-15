import { describe, it, expect } from "vitest";
import {
  harnessSlice,
  agentBusy,
  agentIdle,
  agentAwaitingInput,
  fileEditing,
  fileEdited,
  taskActivated,
  harnessSessionEnded,
  activeSessionChanged,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import type { HarnessState } from "../store/slices/harnessSlice";

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

const emptyState: HarnessState = {
  sessionStatuses: {},
  sessionActivity: {},
  activeTerminalSessionId: null,
  liveTerminalSessionId: null,
  sessionsList: [],
  lastTaskActivatedAt: null,
};

function reduce(
  state: HarnessState,
  ...actions: ReturnType<(typeof harnessSlice.actions)[keyof typeof harnessSlice.actions]>[]
): HarnessState {
  return actions.reduce((s, a) => harnessSlice.reducer(s, a) as HarnessState, state);
}

// ---------------------------------------------------------------------------

describe("harnessSlice — session lifecycle", () => {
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

  it("agentAwaitingInput sets status", () => {
    const state = reduce(emptyState, agentAwaitingInput({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("awaiting-input");
  });

  it("multiple agent status transitions in sequence", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    expect(state.sessionStatuses[1]).toBe("busy");
    state = reduce(state, agentIdle({ sessionId: 1, now: 2000 }));
    expect(state.sessionStatuses[1]).toBe("idle");
    state = reduce(state, agentAwaitingInput({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("awaiting-input");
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

describe("harnessSlice — task activated resets activity", () => {
  it("taskActivated clears turns for the session", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(state, fileEdited({ sessionId: 1, filePaths: ["/ws/a.ts"], now: 1100 }));
    expect(state.sessionActivity[1].turns.length).toBeGreaterThan(0);

    state = reduce(state, taskActivated({ sessionId: 1 }));
    expect(state.sessionActivity[1].turns).toHaveLength(0);
    expect(state.sessionActivity[1].currentTurnId).toBeNull();
    expect(state.sessionActivity[1].editingNowPath).toBeNull();
  });
});

describe("harnessSlice — session ID management", () => {
  it("activeSessionChanged updates active terminal session ID", () => {
    const state = reduce(emptyState, activeSessionChanged(2));
    expect(state.activeTerminalSessionId).toBe(2);
  });

  it("activeSessionChanged handles null", () => {
    let state = reduce(emptyState, activeSessionChanged(1));
    state = reduce(state, activeSessionChanged(null));
    expect(state.activeTerminalSessionId).toBeNull();
  });

  it("liveSessionChanged updates live terminal session ID", () => {
    const state = reduce(emptyState, userLiveSessionChanged(3));
    expect(state.liveTerminalSessionId).toBe(3);
  });
});

describe("harnessSlice — multi-session isolation", () => {
  it("statuses in one session do not affect another", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1, now: 1000 }));
    state = reduce(state, agentAwaitingInput({ sessionId: 2 }));
    expect(state.sessionStatuses[1]).toBe("busy");
    expect(state.sessionStatuses[2]).toBe("awaiting-input");
    state = reduce(state, agentIdle({ sessionId: 1, now: 2000 }));
    expect(state.sessionStatuses[1]).toBe("idle");
    expect(state.sessionStatuses[2]).toBe("awaiting-input");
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
