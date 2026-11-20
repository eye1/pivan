import { describe, it, expect } from "vitest";
import {
  selectActivePiRpcCockpitSessionIds,
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
  selectTurns,
} from "../store/selectors/harnessSelectors";
import { createTestStore } from "./factories/store";
import {
  agentBusy,
  fileEdited,
  agentIdle,
  harnessSessionEnded,
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
} from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionRemoved,
  textReceived,
  thinkingReceived,
} from "../features/session-interaction/state/piRpcSlice";
import { diffRecordUpserted } from "../store/slices/diffRecordsSlice";
import type { RootState } from "../store/store";

function getState(): RootState {
  return createTestStore().getState() as RootState;
}

describe("harnessSelectors — default state", () => {
  it("selectLiveCockpitSessionId returns null", () => {
    expect(selectLiveCockpitSessionId(getState())).toBeNull();
  });

  it("selectLivePiRpcSessionId returns null", () => {
    expect(selectLivePiRpcSessionId(getState())).toBeNull();
  });

  it("selectTurns returns empty array when no activity", () => {
    expect(selectTurns(getState())).toEqual([]);
  });
});

describe("harnessSelectors — populated state", () => {
  function makePopulatedStore() {
    const store = createTestStore();
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 1,
        rpcSessionId: "sid-1",
        context: {
          runId: "workflow-1",
          epicId: "E0007",
          taskId: "T0190",
          taskSlug: "kanban-cockpit-status-context",
          taskPath: "/ws/epics/E0007-repohub-gui/T0190-kanban-cockpit-status-context",
        },
      }),
    );
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnected("sid-1"));
    store.dispatch(userLiveSessionChanged(1));
    store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "editing" }));
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/a.ts"],
        now: 1100,
        diffPayload: { before: "old", after: "new" },
      }),
    );
    store.dispatch(agentIdle({ sessionId: 1, now: 2000 }));
    return store;
  }

  it("selectTurns returns turns when session has activity", () => {
    const store = makePopulatedStore();
    const turns = selectTurns(store.getState() as RootState);
    expect(turns.length).toBe(1);
  });

  it("selectLiveCockpitSessionId and selectLivePiRpcSessionId return live Pi session", () => {
    const store = makePopulatedStore();
    expect(selectLiveCockpitSessionId(store.getState() as RootState)).toBe(1);
    expect(selectLivePiRpcSessionId(store.getState() as RootState)).toBe("sid-1");
  });

  it("selectActivePiRpcCockpitSessionIds excludes ended registered Pi tabs", () => {
    const store = makePopulatedStore();
    expect(selectActivePiRpcCockpitSessionIds(store.getState() as RootState)).toEqual([1]);

    store.dispatch(sessionDisconnected("sid-1"));
    store.dispatch(harnessSessionEnded({ sessionId: 1 }));

    expect((store.getState() as RootState).harness.piRpcSessionIds).toEqual([1]);
    expect(selectActivePiRpcCockpitSessionIds(store.getState() as RootState)).toEqual([]);
  });

  it("selectTurns hydrates edit payloads from diff records", () => {
    const store = createTestStore();
    store.dispatch(userLiveSessionChanged(1));
    store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "editing" }));
    store.dispatch(
      diffRecordUpserted({
        id: "pi:1:tool-1:/a.ts",
        source: "pi-rpc-tool-result-diff",
        path: "/a.ts",
        createdTs: 1100,
        before: "old from record",
        after: "new from record",
        sessionId: 1,
        turnId: "turn-1-1000",
        toolCallId: "tool-1",
        toolName: "edit",
      }),
    );
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/a.ts"],
        now: 1100,
        diffRecordId: "pi:1:tool-1:/a.ts",
      }),
    );

    const edit = selectTurns(store.getState() as RootState)[0].files["/a.ts"].edits[0];
    expect(edit.before).toBe("old from record");
    expect(edit.after).toBe("new from record");
    expect(edit.toolCallId).toBe("tool-1");
  });
});

describe("harnessSelectors — connection lifetime", () => {
  it("counts connected no-turn, busy and idle sessions without depending on activity or selection", () => {
    const store = createTestStore();
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 12, rpcSessionId: "resumed" }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([]);
    store.dispatch(sessionConnecting("resumed"));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([]);
    store.dispatch(sessionConnected("resumed"));
    expect(store.getState().harness.sessionStatuses[12]).toBeUndefined();
    expect(store.getState().piRpc.sessions.resumed.isRunning).toBe(false);
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([12]);
    store.dispatch(userLiveSessionChanged(99));
    store.dispatch(agentBusy({ sessionId: 12, now: 1 }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([12]);
    store.dispatch(agentIdle({ sessionId: 12, now: 2 }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([12]);
    // A retained tab and stale idle activity cannot outweigh actual disconnection.
    store.dispatch(sessionDisconnected("resumed"));
    expect(store.getState().harness.piRpcSessionIds).toEqual([12]);
    expect(store.getState().harness.sessionStatuses[12]).toBeDefined();
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([]);
  });

  it("joins the current RPC mapping and recalculates on unregister/removal", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("old"));
    store.dispatch(sessionConnected("old"));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 12, rpcSessionId: "old" }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([12]);
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 12, rpcSessionId: "replacement" }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([]);
    store.dispatch(sessionConnecting("replacement"));
    store.dispatch(sessionConnected("replacement"));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([12]);
    store.dispatch(sessionRemoved("replacement"));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([]);
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 12, rpcSessionId: "old" }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([12]);
    store.dispatch(piRpcSessionUnregistered(12));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toEqual([]);
  });
});

describe("harnessSelectors — active cockpit ID reference stability", () => {
  function connectedStore(...ids: Array<[number, string]>) {
    const store = createTestStore();
    for (const [cockpitSessionId, rpcSessionId] of ids) {
      store.dispatch(sessionConnecting(rpcSessionId));
      store.dispatch(sessionConnected(rpcSessionId));
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId }));
    }
    return store;
  }

  it("keeps the array reference across real text/thinking deltas for relevant and unrelated sessions", () => {
    const store = connectedStore([1, "rpc-1"], [2, "rpc-2"]);
    store.dispatch(sessionConnecting("unregistered"));
    const first = selectActivePiRpcCockpitSessionIds(store.getState());
    expect(first).toEqual([1, 2]);

    for (const sessionId of ["rpc-1", "rpc-2", "unregistered"]) {
      const before = store.getState();
      store.dispatch(textReceived({ sessionId, delta: "chunk" }));
      store.dispatch(thinkingReceived({ sessionId, delta: "thought" }));
      const after = store.getState();
      // The stream really replaced the sessions map; only the projected output is unchanged.
      expect(after.piRpc.sessions).not.toBe(before.piRpc.sessions);
      expect(after).not.toBe(before);
      const next = selectActivePiRpcCockpitSessionIds(after);
      expect(next).toEqual([1, 2]);
      expect(next).toBe(first);
    }
  });

  it("keeps the stable empty output across unrelated updates", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("lone"));
    const first = selectActivePiRpcCockpitSessionIds(store.getState());
    expect(first).toEqual([]);
    store.dispatch(textReceived({ sessionId: "lone", delta: "x" }));
    store.dispatch(userLiveSessionChanged(7));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toBe(first);
  });

  it("retains the reference for lifecycle changes that leave the ordered output unchanged", () => {
    const store = connectedStore([1, "rpc-1"]);
    const first = selectActivePiRpcCockpitSessionIds(store.getState());
    // A disconnected registration is excluded, so the output is unchanged.
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 2, rpcSessionId: "rpc-2" }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toBe(first);
    // A connected-to-connected remap of another cockpit id keeps the same numeric output.
    store.dispatch(sessionConnecting("rpc-1b"));
    store.dispatch(sessionConnected("rpc-1b"));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "rpc-1b" }));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toBe(first);
    store.dispatch(piRpcSessionUnregistered(2));
    expect(selectActivePiRpcCockpitSessionIds(store.getState())).toBe(first);
  });

  it("returns a new current value and reference whenever the ordered output changes", () => {
    const store = connectedStore([1, "rpc-1"]);
    const seen: number[][] = [selectActivePiRpcCockpitSessionIds(store.getState())];
    const step = (expected: number[]) => {
      const next = selectActivePiRpcCockpitSessionIds(store.getState());
      expect(next).toEqual(expected);
      expect(next).not.toBe(seen[seen.length - 1]);
      seen.push(next);
    };
    store.dispatch(sessionConnecting("rpc-2"));
    store.dispatch(sessionConnected("rpc-2"));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 2, rpcSessionId: "rpc-2" }));
    step([1, 2]); // register + connect
    store.dispatch(sessionDisconnected("rpc-1"));
    step([2]); // disconnect
    store.dispatch(sessionConnecting("rpc-1"));
    store.dispatch(sessionConnected("rpc-1"));
    step([1, 2]); // reconnect keeps registered-ID order
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "replacement" }));
    step([2]); // remap to an unconnected RPC id
    store.dispatch(sessionConnecting("replacement"));
    store.dispatch(sessionConnected("replacement"));
    step([1, 2]);
    store.dispatch(sessionRemoved("rpc-2"));
    step([1]); // session removal
    store.dispatch(piRpcSessionUnregistered(1));
    step([]); // unregister
  });

  it("preserves the registered-ID order when it changes", () => {
    const store = connectedStore([5, "rpc-5"], [3, "rpc-3"]);
    const first = selectActivePiRpcCockpitSessionIds(store.getState());
    expect(first).toEqual([5, 3]);
    store.dispatch(piRpcSessionUnregistered(5));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 5, rpcSessionId: "rpc-5" }));
    const reordered = selectActivePiRpcCockpitSessionIds(store.getState());
    expect(reordered).toEqual([3, 5]);
    expect(reordered).not.toBe(first);
  });
});

describe("harnessSelectors — edge cases", () => {
  it("selectTurns returns empty array when live session has no activity", () => {
    const store = createTestStore();
    store.dispatch(userLiveSessionChanged(1));
    expect(selectTurns(store.getState() as RootState)).toEqual([]);
  });
});
