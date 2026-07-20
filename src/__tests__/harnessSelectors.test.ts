import { describe, it, expect } from "vitest";
import {
  selectActivePiRpcCockpitSessionIds,
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
  selectEditingNowPath,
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
} from "../store/slices/harnessSlice";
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

  it("selectEditingNowPath returns null when no activity", () => {
    expect(selectEditingNowPath(getState())).toBeNull();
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
          taskId: "T190",
          taskSlug: "kanban-cockpit-status-context",
          taskPath: "/ws/epics/E0007-repohub-gui/T190-kanban-cockpit-status-context",
        },
      }),
    );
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

  it("selectEditingNowPath returns null after agent idle", () => {
    const store = makePopulatedStore();
    expect(selectEditingNowPath(store.getState() as RootState)).toBeNull();
  });

  it("selectLiveCockpitSessionId and selectLivePiRpcSessionId return live Pi session", () => {
    const store = makePopulatedStore();
    expect(selectLiveCockpitSessionId(store.getState() as RootState)).toBe(1);
    expect(selectLivePiRpcSessionId(store.getState() as RootState)).toBe("sid-1");
  });

  it("selectActivePiRpcCockpitSessionIds excludes ended registered Pi tabs", () => {
    const store = makePopulatedStore();
    expect(selectActivePiRpcCockpitSessionIds(store.getState() as RootState)).toEqual([1]);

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

describe("harnessSelectors — edge cases", () => {
  it("selectTurns returns empty array when live session has no activity", () => {
    const store = createTestStore();
    store.dispatch(userLiveSessionChanged(1));
    expect(selectTurns(store.getState() as RootState)).toEqual([]);
    expect(selectEditingNowPath(store.getState() as RootState)).toBeNull();
  });
});
