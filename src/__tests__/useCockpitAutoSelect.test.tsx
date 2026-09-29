import { describe, it, expect } from "vitest";
import { createTestStore } from "./factories/index";
import { renderHookWithProviders } from "./test-utils";
import {
  agentBusy,
  agentIdle,
  fileEdited,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import { selectCockpitSessionFiles } from "../features/cockpit/state/cockpitSelectors";
import { useCockpitAutoSelect } from "../features/cockpit/hooks/useCockpitAutoSelect";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createStore() {
  const store = createTestStore();
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(sessionsSlice.actions.sessionCleared(1));
  return store;
}

type AppStore = ReturnType<typeof createStore>;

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

function visibleFiles(store: AppStore) {
  return selectCockpitSessionFiles(store.getState());
}

// ---------------------------------------------------------------------------
// useCockpitAutoSelect
// ---------------------------------------------------------------------------

describe("useCockpitAutoSelect", () => {
  it("does not dispatch when liveCockpitSessionId is null", () => {
    const store = createStore();
    seedTurn(store);

    renderHookWithProviders(() => useCockpitAutoSelect(null, visibleFiles(store)), { store });

    // State should be unchanged (no cockpitDiffSelected dispatch)
    const state = store.getState();
    expect(state.sessions.byId[1]?.cockpitDiffSelection).toBeNull();
  });

  it("auto-selects newest edited file when no current selection exists", () => {
    const store = createStore();
    seedTurn(store);
    renderHookWithProviders(() => useCockpitAutoSelect(1, visibleFiles(store)), { store });

    const state = store.getState();
    const selection = state.sessions.byId[1]?.cockpitDiffSelection;
    expect(selection).toEqual({ path: "/a.ts" });
  });

  it("does not dispatch when desired === current", () => {
    const store = createStore();
    seedTurn(store);

    // Pre-set current selection to match what the selector will return
    store.dispatch({
      type: "sessions/cockpitDiffSelected",
      payload: { sessionId: 1, selection: { path: "/a.ts" } },
    });

    renderHookWithProviders(() => useCockpitAutoSelect(1, visibleFiles(store)), { store });

    // Selection should still be the same (no re-dispatch)
    const after = store.getState();
    expect(after.sessions.byId[1]?.cockpitDiffSelection).toEqual({ path: "/a.ts" });
  });
});
