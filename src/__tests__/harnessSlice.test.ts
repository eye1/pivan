import { describe, it, expect } from "vitest";
import {
  harnessSlice,
  agentBusy,
  agentIdle,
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
  it("sessionEnded removes the session status", () => {
    const state = reduce(emptyState, agentBusy({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("busy");

    const endState = reduce(state, harnessSessionEnded({ sessionId: 1 }));
    expect(endState.sessionStatuses[1]).toBeUndefined();
  });

  it("sessionEnded for non-existent session is a no-op", () => {
    const endState = reduce(emptyState, harnessSessionEnded({ sessionId: 99 }));
    expect(endState.sessionStatuses).toEqual({});
  });
});

describe("harnessSlice — agent status", () => {
  it("agentBusy sets the busy status", () => {
    const state = reduce(emptyState, agentBusy({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("busy");
  });

  it("agentIdle sets the idle status", () => {
    let state = reduce(emptyState, agentBusy({ sessionId: 1 }));
    state = reduce(state, agentIdle({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("idle");
  });

  it("agentIdle without prior activity still sets status to idle", () => {
    const state = reduce(emptyState, agentIdle({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("idle");
  });

  it("multiple agent status transitions in sequence", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("busy");
    state = reduce(state, agentIdle({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("idle");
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
    state = reduce(state, agentBusy({ sessionId: 1 }));
    state = reduce(state, agentIdle({ sessionId: 2 }));
    expect(state.sessionStatuses[1]).toBe("busy");
    expect(state.sessionStatuses[2]).toBe("idle");
    state = reduce(state, agentIdle({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBe("idle");
    expect(state.sessionStatuses[2]).toBe("idle");
  });

  it("sessionEnded for one session does not clear another", () => {
    let state = reduce(emptyState);
    state = reduce(state, agentBusy({ sessionId: 1 }));
    state = reduce(state, agentBusy({ sessionId: 2 }));
    state = reduce(state, harnessSessionEnded({ sessionId: 1 }));
    expect(state.sessionStatuses[1]).toBeUndefined();
    expect(state.sessionStatuses[2]).toBe("busy");
  });
});
