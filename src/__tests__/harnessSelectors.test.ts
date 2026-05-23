import { describe, it, expect } from "vitest";
import {
  selectLiveTerminalSessionId,
  selectLivePiRpcSessionId,
  selectEditingNowPath,
  selectTurns,
} from "../store/selectors/harnessSelectors";
import { createTestStore } from "./factories/store";
import {
  agentBusy,
  fileEdited,
  agentIdle,
  userLiveSessionChanged,
  piRpcSessionRegistered,
} from "../store/slices/harnessSlice";
import type { RootState } from "../store/store";

function getState(): RootState {
  return createTestStore().getState() as RootState;
}

describe("harnessSelectors — default state", () => {
  it("selectLiveTerminalSessionId returns null", () => {
    expect(selectLiveTerminalSessionId(getState())).toBeNull();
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
    store.dispatch(piRpcSessionRegistered({ bridgeSessionId: 1, rpcSessionId: "sid-1" }));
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

  it("selectLiveTerminalSessionId and selectLivePiRpcSessionId return live Pi session", () => {
    const store = makePopulatedStore();
    expect(selectLiveTerminalSessionId(store.getState() as RootState)).toBe(1);
    expect(selectLivePiRpcSessionId(store.getState() as RootState)).toBe("sid-1");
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
