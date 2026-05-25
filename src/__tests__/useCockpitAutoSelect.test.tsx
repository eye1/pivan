import { describe, it, expect } from "vitest";
import { renderHook } from "@testing-library/react";
import { configureStore } from "@reduxjs/toolkit";
import { Provider } from "react-redux";
import type { ReactNode } from "react";
import {
  harnessSlice,
  agentBusy,
  agentIdle,
  fileEdited,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { useCockpitAutoSelect } from "../hooks/useCockpitAutoSelect";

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
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(sessionsSlice.actions.sessionCreated(1));
  return store;
}

type AppStore = ReturnType<typeof createStore>;

function wrapper(store: AppStore) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <Provider store={store}>{children}</Provider>;
  };
}

function seedTurn(store: AppStore) {
  store.dispatch(agentBusy({ sessionId: 1, now: 1000, note: "work" }));
  store.dispatch(
    fileEdited({
      sessionId: 1,
      filePaths: ["/a.ts"],
      now: 1100,
      diffPayload: { before: "old", after: "new" },
    }),
  );
  store.dispatch(agentIdle({ sessionId: 1, now: 2000 }));
}

// ---------------------------------------------------------------------------
// useCockpitAutoSelect
// ---------------------------------------------------------------------------

describe("useCockpitAutoSelect", () => {
  it("does not dispatch when liveCockpitSessionId is null", () => {
    const store = createStore();
    seedTurn(store);

    renderHook(() => useCockpitAutoSelect(null), { wrapper: wrapper(store) });

    // State should be unchanged (no cockpitDiffSelected dispatch)
    const state = store.getState();
    expect(state.sessions.byId[1]?.cockpitDiffSelection).toBeNull();
  });

  it("auto-selects newest edited file when no current selection exists", () => {
    const store = createStore();
    seedTurn(store);
    const before = store.getState();
    const newest = before.harness.sessionActivity[1]?.turns[0];
    expect(newest).toBeDefined();

    renderHook(() => useCockpitAutoSelect(1), { wrapper: wrapper(store) });

    const state = store.getState();
    const selection = state.sessions.byId[1]?.cockpitDiffSelection;
    expect(selection).toEqual({ turnId: newest!.turnId, path: "/a.ts" });
  });

  it("does not dispatch when desired === current", () => {
    const store = createStore();
    seedTurn(store);

    // Pre-set current selection to match what the selector will return
    const state = store.getState();
    const turns = state.harness.sessionActivity[1]?.turns ?? [];
    const newest = turns[0];
    expect(newest).toBeDefined();

    // Set current selection = newest file (which is what the selector returns)
    store.dispatch({
      type: "sessions/cockpitDiffSelected",
      payload: { sessionId: 1, selection: { turnId: newest.turnId, path: "/a.ts" } },
    });

    renderHook(() => useCockpitAutoSelect(1), { wrapper: wrapper(store) });

    // Selection should still be the same (no re-dispatch)
    const after = store.getState();
    expect(after.sessions.byId[1]?.cockpitDiffSelection).toEqual({
      turnId: newest.turnId,
      path: "/a.ts",
    });
  });
});
