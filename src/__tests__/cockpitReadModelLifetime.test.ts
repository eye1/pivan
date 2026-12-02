import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { Provider, useSelector } from "react-redux";
import { render } from "@testing-library/react";
import { store } from "../store/store";
import {
  selectCockpitArtifactView,
  selectCockpitChecklist,
  selectCockpitTrace,
  selectCockpitFriction,
  selectCockpitPlan,
  selectCockpitTechSpec,
} from "../features/cockpit/state/cockpitSelectors";
import {
  harnessSessionEnded,
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import {
  cockpitContentLoaded,
  sessionCleared,
  sessionRemoved,
} from "../store/slices/sessionsSlice";
import { createTestStore } from "./factories/store";

// Real production reducers, selector graph and middleware registration; no native effects.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

function seedSession(sessionId: number) {
  const payload = `synthetic-${sessionId}:` + "x".repeat(8192);
  store.dispatch(
    piRpcSessionRegistered({ cockpitSessionId: sessionId, rpcSessionId: `rpc-${sessionId}` }),
  );
  store.dispatch(
    cockpitContentLoaded({
      sessionId,
      checklistPath: `/fixture/${sessionId}/checklist.md`,
      checklistContent: payload,
      tracePath: `/fixture/${sessionId}/trace.md`,
      traceContent: payload,
      frictionPath: `/fixture/${sessionId}/friction.md`,
      frictionContent: payload,
      planPath: `/fixture/${sessionId}/plan.md`,
      planContent: payload,
      techSpecPath: `/fixture/${sessionId}/tech-spec.md`,
      techSpecContent: payload,
    }),
  );
  return { payload };
}

function readCockpit(sessionId: number) {
  store.dispatch(userLiveSessionChanged(sessionId));
  selectCockpitArtifactView(store.getState());
}

function closeSession(sessionId: number) {
  store.dispatch(harnessSessionEnded({ sessionId }));
  store.dispatch(sessionRemoved(sessionId));
  store.dispatch(piRpcSessionUnregistered(sessionId));
}

function expectEmptyCachedResults() {
  // Deliberately do not invoke selectors with the new state: no mounted reader may rescue cleanup.
  expect(selectCockpitChecklist.lastResult()).toEqual({ path: null, content: "" });
  for (const selector of [
    selectCockpitTrace,
    selectCockpitFriction,
    selectCockpitPlan,
    selectCockpitTechSpec,
  ]) {
    expect(selector.lastResult()).toEqual({ path: null, content: null });
  }
  const artifacts = selectCockpitArtifactView.lastResult();
  expect(artifacts.checklistTab).toBeNull();
  expect(artifacts.traceTab).toBeNull();
  expect(artifacts.frictionTab).toBeNull();
  expect(artifacts.planTab).toBeNull();
  expect(artifacts.techSpecTab).toBeNull();
}

afterEach(() => {
  closeSession(1);
  closeSession(2);
  store.dispatch(userLiveSessionChanged(null));
});

describe("Cockpit bulk read-model lifetime", () => {
  it("releases every cached bulk result after closure without a mounted reader", () => {
    const { payload } = seedSession(1);
    readCockpit(1);
    expect(selectCockpitTrace.lastResult().content).toBe(payload);

    closeSession(1);
    expect(store.getState().sessions.byId[1]).toBeUndefined();
    expectEmptyCachedResults();
  });

  it("releases results when the React selector consumer unmounts before closure", () => {
    seedSession(1);
    store.dispatch(userLiveSessionChanged(1));
    function CockpitReader() {
      useSelector(selectCockpitArtifactView);
      return null;
    }
    const view = render(
      createElement(Provider, {
        stabilityCheck: "always",
        store,
        children: createElement(CockpitReader),
      }),
    );
    expect(selectCockpitArtifactView.lastResult().traceTab).not.toBeNull();
    view.unmount();
    closeSession(1);
    expectEmptyCachedResults();
  });

  it("does not confuse weak-cache clearing with releasing Reselect's last result", () => {
    const reducerOnlyStore = createTestStore();
    reducerOnlyStore.dispatch(userLiveSessionChanged(1));
    reducerOnlyStore.dispatch(
      cockpitContentLoaded({
        sessionId: 1,
        checklistPath: null,
        checklistContent: "",
        tracePath: "/fixture/trace.md",
        traceContent: "closed synthetic trace",
        frictionPath: null,
        frictionContent: null,
        planPath: null,
        planContent: null,
      }),
    );
    selectCockpitTrace(reducerOnlyStore.getState());
    reducerOnlyStore.dispatch(sessionRemoved(1));
    selectCockpitTrace.clearCache();
    selectCockpitTrace.memoizedResultFunc.clearCache();
    expect(selectCockpitTrace.lastResult().content).toBe("closed synthetic trace");
    expect(selectCockpitTrace(reducerOnlyStore.getState()).content).toBeNull();
  });

  it("refreshes stale hidden results to another active session without clearing its facts", () => {
    seedSession(1);
    const second = seedSession(2);
    readCockpit(1);
    store.dispatch(userLiveSessionChanged(2)); // No subsequent selector consumer.
    const active = store.getState();
    closeSession(1);
    const after = store.getState();
    expect(after.sessions.byId[2]).toBe(active.sessions.byId[2]);
    expect(after.harness.liveCockpitSessionId).toBe(2);
    expect(selectCockpitTrace.lastResult().content).toBe(second.payload);
    expect(selectCockpitArtifactView.lastResult().traceTab?.content).toBe(second.payload);
    expect(after.tabs).toBe(active.tabs);
    expect(after.selection).toBe(active.selection);
    expect(after.uiPrefs).toBe(active.uiPrefs);
  });

  it("keeps active derived results valid when a different session closes", () => {
    seedSession(1);
    seedSession(2);
    readCockpit(2);
    const trace = selectCockpitTrace.lastResult();
    closeSession(1);
    expect(selectCockpitTrace.lastResult()).toEqual(trace);
    expect(store.getState().harness.liveCockpitSessionId).toBe(2);
  });

  it("handles reversed removal order, repeated closure and missing sessions", () => {
    for (let iteration = 0; iteration < 3; iteration++) {
      seedSession(1);
      readCockpit(1);
      store.dispatch(piRpcSessionUnregistered(1));
      store.dispatch(sessionRemoved(1));
      store.dispatch(harnessSessionEnded({ sessionId: 1 }));
      closeSession(1);
      closeSession(999);
      expectEmptyCachedResults();
    }
  });

  it("refreshes cleared artifacts", () => {
    seedSession(1);
    readCockpit(1);
    store.dispatch(sessionCleared(1));
    expect(selectCockpitTrace.lastResult().content).toBeNull();
    expect(selectCockpitChecklist.lastResult().content).toBe("");
    expect(selectCockpitArtifactView.lastResult().techSpecTab).toBeNull();
    expect(store.getState().harness.piRpcSessionIds).toContain(1);
  });

  it("refreshes committed removal state even if a downstream subscriber throws", () => {
    seedSession(1);
    readCockpit(1);
    const failure = new Error("synthetic subscriber failure");
    const unsubscribe = store.subscribe(() => {
      throw failure;
    });
    try {
      expect(() => store.dispatch(sessionRemoved(1))).toThrow(failure);
      expect(store.getState().sessions.byId[1]).toBeUndefined();
      expectEmptyCachedResults();
    } finally {
      unsubscribe();
    }
  });

  it("preserves action/thunk return values and emits no extra Redux actions", () => {
    seedSession(1);
    readCockpit(1);
    const notifications = vi.fn();
    const unsubscribe = store.subscribe(notifications);
    try {
      const action = harnessSessionEnded({ sessionId: 1 });
      expect(store.dispatch(action)).toBe(action);
      expect(notifications).toHaveBeenCalledTimes(1);
      expect(
        store.dispatch((dispatch) => {
          dispatch(sessionRemoved(1));
          return "closed";
        }),
      ).toBe("closed");
      expect(notifications).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribe();
    }
  });
});
