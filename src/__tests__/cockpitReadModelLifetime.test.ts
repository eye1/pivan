import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { Provider, useSelector } from "react-redux";
import { render } from "@testing-library/react";
import { store } from "../store/store";
import { selectTurns } from "../store/selectors/harnessSelectors";
import {
  selectCockpitArtifactView,
  selectCockpitChecklist,
  selectCockpitTrace,
  selectCockpitFriction,
  selectCockpitPlan,
  selectCockpitTechSpec,
  selectCockpitSessionFiles,
  selectCockpitCapturedFiles as selectCockpitSessionFilesIncludingHarness,
} from "../features/cockpit/state/cockpitSelectors";
import {
  agentBusy,
  fileEdited,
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
import { diffRecordUpserted, diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/index";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";

// Real production reducers, selector graph and middleware registration; no native effects.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined) }));

function seedSession(sessionId: number) {
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/fixture" })));
  const path = `/fixture/tmp/E0005/T0001/source-worktree/${sessionId}.ts`;
  const payload = `synthetic-${sessionId}:` + "x".repeat(8192);
  store.dispatch(
    piRpcSessionRegistered({ cockpitSessionId: sessionId, rpcSessionId: `rpc-${sessionId}` }),
  );
  store.dispatch(agentBusy({ sessionId, now: 1000 }));
  store.dispatch(
    diffRecordUpserted({
      id: `record-${sessionId}`,
      sessionId,
      source: "pi-rpc-tool-result-diff",
      path,
      createdTs: 1100,
      before: payload,
      after: payload + "changed",
      hunks: [
        {
          path,
          beforeStartLine: 1,
          beforeEndLine: 1,
          afterStartLine: 1,
          afterEndLine: 1,
          oldText: payload,
          newText: payload + "changed",
        },
      ],
    }),
  );
  store.dispatch(
    fileEdited({ sessionId, filePaths: [path], now: 1100, diffRecordId: `record-${sessionId}` }),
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
  return { path, payload };
}

function readCockpit(sessionId: number) {
  store.dispatch(userLiveSessionChanged(sessionId));
  const state = store.getState();
  selectCockpitArtifactView(state);
  selectCockpitSessionFiles(state);
  selectCockpitSessionFilesIncludingHarness(state);
}

function closeSession(sessionId: number) {
  store.dispatch(harnessSessionEnded({ sessionId }));
  store.dispatch(sessionRemoved(sessionId));
  store.dispatch(diffRecordsClearedForSession(sessionId));
  store.dispatch(piRpcSessionUnregistered(sessionId));
}

function expectEmptyCachedResults() {
  // Deliberately do not invoke selectors with the new state: no mounted reader may rescue cleanup.
  expect(selectTurns.lastResult()).toEqual([]);
  expect(selectCockpitSessionFiles.lastResult()).toEqual([]);
  expect(selectCockpitSessionFilesIncludingHarness.lastResult()).toEqual([]);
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
    const { path, payload } = seedSession(1);
    readCockpit(1);
    expect(selectTurns.lastResult()[0].files[path].edits[0].hunks?.[0].oldText).toBe(payload);
    expect(selectCockpitTrace.lastResult().content).toBe(payload);
    expect(selectCockpitSessionFiles.lastResult()).toHaveLength(1);
    expect(selectCockpitSessionFilesIncludingHarness.lastResult()).toHaveLength(1);

    closeSession(1);
    const state = store.getState();
    expect(state.harness.sessionActivity[1]).toBeUndefined();
    expect(state.sessions.byId[1]).toBeUndefined();
    expect(state.diffRecords.byId["record-1"]).toBeUndefined();
    expectEmptyCachedResults();
  });

  it("releases results when the React selector consumer unmounts before closure", () => {
    seedSession(1);
    store.dispatch(userLiveSessionChanged(1));
    function CockpitReader() {
      useSelector(selectCockpitArtifactView);
      useSelector(selectCockpitSessionFiles);
      useSelector(selectCockpitSessionFilesIncludingHarness);
      return null;
    }
    const view = render(
      createElement(Provider, {
        stabilityCheck: "always",
        store,
        children: createElement(CockpitReader),
      }),
    );
    expect(selectCockpitSessionFiles.lastResult()).toHaveLength(1);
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
    expect(after.harness.sessionActivity[2]).toBe(active.harness.sessionActivity[2]);
    expect(after.sessions.byId[2]).toBe(active.sessions.byId[2]);
    expect(after.diffRecords.byId["record-2"]).toBe(active.diffRecords.byId["record-2"]);
    expect(after.harness.liveCockpitSessionId).toBe(2);
    expect(selectTurns.lastResult()[0].files[second.path].edits[0].before).toBe(second.payload);
    expect(selectCockpitTrace.lastResult().content).toBe(second.payload);
    expect(selectCockpitArtifactView.lastResult().traceTab?.content).toBe(second.payload);
    expect(selectCockpitSessionFiles.lastResult()[0].path).toBe(second.path);
    expect(selectCockpitSessionFilesIncludingHarness.lastResult()[0].path).toBe(second.path);
    expect(after.tabs).toBe(active.tabs);
    expect(after.selection).toBe(active.selection);
    expect(after.uiPrefs).toBe(active.uiPrefs);
  });

  it("keeps active derived results valid when a different session closes", () => {
    seedSession(1);
    seedSession(2);
    readCockpit(2);
    const turns = selectTurns.lastResult();
    const files = selectCockpitSessionFiles.lastResult();
    const trace = selectCockpitTrace.lastResult();
    closeSession(1);
    // Diff-index changes may rehydrate edits, but surviving payload identity/content stays correct.
    expect(selectTurns.lastResult()).toEqual(turns);
    expect(selectCockpitSessionFiles.lastResult()).toEqual(files);
    expect(selectCockpitTrace.lastResult()).toEqual(trace);
    expect(store.getState().harness.liveCockpitSessionId).toBe(2);
  });

  it("handles reversed removal order, repeated closure and missing sessions", () => {
    for (let iteration = 0; iteration < 3; iteration++) {
      seedSession(1);
      readCockpit(1);
      store.dispatch(piRpcSessionUnregistered(1));
      store.dispatch(diffRecordsClearedForSession(1));
      store.dispatch(sessionRemoved(1));
      store.dispatch(harnessSessionEnded({ sessionId: 1 }));
      closeSession(1);
      closeSession(999);
      expectEmptyCachedResults();
    }
  });

  it("refreshes cleared artifacts without removing still-live turn data", () => {
    seedSession(1);
    readCockpit(1);
    const turns = selectTurns.lastResult();
    store.dispatch(sessionCleared(1));
    expect(selectCockpitTrace.lastResult().content).toBeNull();
    expect(selectCockpitChecklist.lastResult().content).toBe("");
    expect(selectCockpitArtifactView.lastResult().techSpecTab).toBeNull();
    expect(selectTurns.lastResult()).toBe(turns);
    expect(store.getState().harness.piRpcSessionIds).toContain(1);
  });

  it("does not eagerly project hidden views on ordinary streaming facts", () => {
    seedSession(1);
    readCockpit(1);
    const turns = selectTurns.lastResult();
    const recomputations = selectTurns.recomputations();
    store.dispatch(
      fileEdited({
        sessionId: 1,
        filePaths: ["/fixture/new.ts"],
        now: 1200,
        diffPayload: { before: "old", after: "new" },
      }),
    );
    expect(selectTurns.recomputations()).toBe(recomputations);
    expect(selectTurns.lastResult()).toBe(turns);
    expect(selectTurns(store.getState())[0].files["/fixture/new.ts"]).toBeDefined();
  });

  it("refreshes committed removal state even if a downstream subscriber throws", () => {
    seedSession(1);
    readCockpit(1);
    const failure = new Error("synthetic subscriber failure");
    const unsubscribe = store.subscribe(() => {
      throw failure;
    });
    try {
      expect(() => store.dispatch(harnessSessionEnded({ sessionId: 1 }))).toThrow(failure);
      expect(store.getState().harness.sessionActivity[1]).toBeUndefined();
      expect(selectTurns.lastResult()).toEqual([]);
      expect(selectCockpitSessionFiles.lastResult()).toEqual([]);
      expect(selectCockpitSessionFilesIncludingHarness.lastResult()).toEqual([]);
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
