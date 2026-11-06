import { describe, it, expect } from "vitest";
import { act } from "@testing-library/react";
import { useAppSelector } from "../store/hooks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/index";
import { cockpitDiffCategoryToggled } from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/index";
import { renderHookWithProviders } from "./test-utils";
import {
  agentBusy,
  agentIdle,
  fileEdited,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionsSlice } from "../store/slices/sessionsSlice";
import {
  selectCockpitCapturedFiles as selectCockpitSessionFiles,
  selectCockpitSessionFiles as selectVisibleFiles,
} from "../features/cockpit/state/cockpitSelectors";
import { useCockpitAutoSelect } from "../features/cockpit/hooks/useCockpitAutoSelect";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function createStore() {
  const store = createTestStore();
  store.dispatch(userLiveSessionChanged(1));
  store.dispatch(sessionsSlice.actions.sessionCreated(1));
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
  it("does not erase an existing physical-worktree selection while root context is loading", () => {
    const store = createStore();
    const selected = { path: "/custom trees/pivan/task/selected.ts" };
    store.dispatch(
      sessionsSlice.actions.cockpitDiffSelected({ sessionId: 1, selection: selected }),
    );
    let ready = false;
    const view = renderHookWithProviders(() => useCockpitAutoSelect(1, [], ready), { store });
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toEqual(selected);
    ready = true;
    view.rerender();
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toBeNull();
  });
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

  it("reacts to live facts and filters without replacing valid per-session choices, including remount", () => {
    const store = createStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    const older = "/ws/tmp/E0005/T1634/source-worktree/older.ts";
    const newer = "/ws/tmp/E0005/T1634/source-worktree/newer.ts";
    const scratch = "/ws/tmp/E0005/T1634/pr-body.md";
    const add = (sessionId: number, path: string, now: number) => {
      store.dispatch(agentBusy({ sessionId, now }));
      store.dispatch(
        fileEdited({ sessionId, filePaths: [path], now, diffPayload: { before: "a", after: "b" } }),
      );
    };
    add(1, older, 1000);
    function useConnectedSelection() {
      const sid = useAppSelector((s) => s.harness.liveCockpitSessionId);
      const files = useAppSelector(selectVisibleFiles);
      useCockpitAutoSelect(sid, files);
    }
    const view = renderHookWithProviders(useConnectedSelection, { store });
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toEqual({ path: older });
    act(() => {
      add(1, newer, 2000);
      add(1, older, 2100);
      add(1, scratch, 2200);
    });
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toEqual({ path: older });
    act(() => {
      add(2, newer, 3000);
      store.dispatch(userLiveSessionChanged(2));
    });
    expect(store.getState().sessions.byId[2].cockpitDiffSelection).toEqual({ path: newer });
    act(() => store.dispatch(userLiveSessionChanged(1)));
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toEqual({ path: older });
    act(() => {
      store.dispatch(cockpitDiffCategoryToggled("scratch"));
      store.dispatch(cockpitDiffCategoryToggled("worktree"));
    });
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toEqual({ path: scratch });
    view.unmount();
    const remount = renderHookWithProviders(useConnectedSelection, { store });
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toEqual({ path: scratch });
    act(() => store.dispatch(cockpitDiffCategoryToggled("scratch")));
    expect(store.getState().sessions.byId[1].cockpitDiffSelection).toBeNull();
    expect(store.getState().sessions.byId[2].cockpitDiffSelection).toEqual({ path: newer });
    remount.unmount();
  });
});
