import { describe, it, expect } from "vitest";
import {
  selectSessionStatuses,
  selectSessionActivity,
  selectActiveTerminalSessionId,
  selectLiveTerminalSessionId,
  selectSessionStatus,
  selectCurrentSessionActivity,
  selectEditingNowPath,
  selectTurns,
  selectTerminalSessions,
} from "../store/selectors/harnessSelectors";
import { createTestStore } from "./factories/store";
import {
  agentBusy,
  fileEdited,
  agentIdle,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionCreated } from "../store/slices/sessionsSlice";
import type { RootState } from "../store/store";

function getState(): RootState {
  return createTestStore().getState() as RootState;
}

// ---------------------------------------------------------------------------
// Default / empty state
// ---------------------------------------------------------------------------

describe("harnessSelectors — default state", () => {
  it("selectSessionStatuses returns empty object", () => {
    expect(selectSessionStatuses(getState())).toEqual({});
  });

  it("selectSessionActivity returns empty object", () => {
    expect(selectSessionActivity(getState())).toEqual({});
  });

  it("selectActiveTerminalSessionId returns null", () => {
    expect(selectActiveTerminalSessionId(getState())).toBeNull();
  });

  it("selectLiveTerminalSessionId returns null", () => {
    expect(selectLiveTerminalSessionId(getState())).toBeNull();
  });

  it("selectSessionStatus returns 'unknown' for missing session", () => {
    expect(selectSessionStatus(1)(getState())).toBe("unknown");
  });

  it("selectCurrentSessionActivity returns null when no live session", () => {
    expect(selectCurrentSessionActivity(getState())).toBeNull();
  });

  it("selectEditingNowPath returns null when no activity", () => {
    expect(selectEditingNowPath(getState())).toBeNull();
  });

  it("selectTurns returns empty array when no activity", () => {
    expect(selectTurns(getState())).toEqual([]);
  });

  it("selectTerminalSessions returns empty array", () => {
    expect(selectTerminalSessions(getState())).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Populated state — simulate session with turns
// ---------------------------------------------------------------------------

describe("harnessSelectors — populated state", () => {
  function makePopulatedStore() {
    const store = createTestStore();
    store.dispatch(sessionCreated(1));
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

  it("selectSessionStatus returns agent status", () => {
    const store = makePopulatedStore();
    expect(selectSessionStatus(1)(store.getState() as RootState)).toBe("idle");
  });

  it("selectCurrentSessionActivity returns activity for live session", () => {
    const store = makePopulatedStore();
    const activity = selectCurrentSessionActivity(store.getState() as RootState);
    expect(activity).not.toBeNull();
    expect(activity!.turns.length).toBeGreaterThanOrEqual(1);
  });

  it("selectTurns returns turns when session has activity", () => {
    const store = makePopulatedStore();
    const turns = selectTurns(store.getState() as RootState);
    expect(turns.length).toBe(1);
  });

  it("selectEditingNowPath returns null after agent idle (no file being edited)", () => {
    const store = makePopulatedStore();
    // After agentIdle, editingNowPath is cleared
    expect(selectEditingNowPath(store.getState() as RootState)).toBeNull();
  });

  it("selectLiveTerminalSessionId returns 1", () => {
    const store = makePopulatedStore();
    expect(selectLiveTerminalSessionId(store.getState() as RootState)).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe("harnessSelectors — edge cases", () => {
  it("selectSessionStatus returns 'unknown' for non-existent session in populated state", () => {
    const store = createTestStore();
    store.dispatch(sessionCreated(1));
    store.dispatch(userLiveSessionChanged(1));
    expect(selectSessionStatus(999)(store.getState() as RootState)).toBe("unknown");
  });

  it("selectCurrentSessionActivity returns null when live session has no activity", () => {
    const store = createTestStore();
    store.dispatch(sessionCreated(1));
    store.dispatch(userLiveSessionChanged(1));
    // No activity dispatched — sessionActivity[1] is undefined
    expect(selectCurrentSessionActivity(store.getState() as RootState)).toBeNull();
  });
});
