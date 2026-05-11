import { describe, it, expect } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import {
  harnessSlice,
  agentBusy,
  agentIdle,
  fileEdited,
  liveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionsSlice, sessionCreated, cockpitDiffSelected } from "../store/slices/sessionsSlice";
import {
  selectVisibleTurnsForLiveSession,
  selectDesiredCockpitDiff,
} from "../store/selectors/cockpitSelectors";
import type { RootState } from "../store/store";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createStore() {
  const store = configureStore({
    reducer: {
      harness: harnessSlice.reducer,
      sessions: sessionsSlice.reducer,
    },
  });
  // Set up live session context: session 1 is the live session
  store.dispatch(sessionCreated(1));
  store.dispatch(liveSessionChanged(1));
  return store;
}

/** Seed a turn with file edits into session 1, return the store. */
function seedTurns(
  store: ReturnType<typeof createStore>,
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
// selectVisibleTurnsForLiveSession
// ---------------------------------------------------------------------------

describe("selectVisibleTurnsForLiveSession", () => {
  it("returns empty array when no turns", () => {
    const store = createStore();
    expect(selectVisibleTurnsForLiveSession(store.getState() as RootState)).toEqual([]);
  });

  it("returns turns that have at least one file with edits", () => {
    const store = seedTurns(createStore());
    const turns = selectVisibleTurnsForLiveSession(store.getState() as RootState);
    expect(turns.length).toBe(1);
    expect(turns[0].turnId).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// selectDesiredCockpitDiff
// ---------------------------------------------------------------------------

describe("selectDesiredCockpitDiff", () => {
  it("returns null when no turns", () => {
    const store = createStore();
    expect(selectDesiredCockpitDiff(store.getState() as RootState)).toBeNull();
  });

  it("returns newest turn's first file when live diff is enabled", () => {
    const store = seedTurns(createStore());
    const result = selectDesiredCockpitDiff(store.getState() as RootState);
    expect(result).not.toBeNull();
    expect(result?.path).toBe("/a.ts");
  });

  it("keeps current selection when live diff is off and selection is still valid", () => {
    const store = seedTurns(createStore());

    // Toggle live diff OFF so selector uses the "keep/clear" branch
    store.dispatch({ type: "sessions/liveDiffToggled", payload: 1 });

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

  it("clears to null when live diff is off and current selection is invalid (turn gone)", () => {
    const store = seedTurns(createStore());

    // Toggle live diff OFF so the selector uses the "keep/clear" branch
    store.dispatch({ type: "sessions/liveDiffToggled", payload: 1 });

    // Set an invalid selection
    store.dispatch(cockpitDiffSelected({ sessionId: 1, selection: { turnId: "gone", path: "x" } }));

    const result = selectDesiredCockpitDiff(store.getState() as RootState);
    expect(result).toBeNull();
  });

  it("clears to null when live diff is off and current selection file is gone", () => {
    const store = seedTurns(createStore());

    // Toggle live diff OFF
    store.dispatch({ type: "sessions/liveDiffToggled", payload: 1 });

    // Get the turnId from the live turn
    const state = store.getState() as RootState;
    const turns = state.harness.sessionActivity[1]?.turns ?? [];
    const newestTurn = turns[0];
    expect(newestTurn).toBeDefined();

    // Set selection with valid turnId but invalid file path
    store.dispatch(
      cockpitDiffSelected({
        sessionId: 1,
        selection: { turnId: newestTurn.turnId, path: "missing.ts" },
      }),
    );

    const result = selectDesiredCockpitDiff(store.getState() as RootState);
    expect(result).toBeNull();
  });
});
