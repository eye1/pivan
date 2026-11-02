import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories/store";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";
import {
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionStatusSnapshotUpdated,
  sessionPathUpdated,
  sessionRestorationStarted,
  activityLoaded,
  turnRunning,
  sessionDiagnostic,
} from "../features/session-interaction/state/piRpcSlice";

describe("originating-session context capacity", () => {
  it("retains valid context samples, including zero/decreases, without leaking replacement lifetimes", () => {
    const store = createTestStore();
    const snapshot = (id = "A") => selectPiSessionStatusSnapshotForSession(store.getState(), id);
    const known = (contextPct = 42) =>
      store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "A", contextPct }));
    store.dispatch(sessionConnecting("A"));
    store.dispatch(sessionConnected("A"));
    known();
    for (const contextPct of [undefined, NaN, Infinity, -1]) {
      store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "A", contextPct }));
      expect(snapshot().contextPct).toBe(42);
    }
    // Defensive boundary checks model malformed external data without weakening action types.
    for (const contextPct of [null, "42"]) {
      store.dispatch({
        type: sessionStatusSnapshotUpdated.type,
        payload: { sessionId: "A", contextPct },
      });
      expect(snapshot().contextPct).toBe(42);
    }
    for (const percent of [17, 0, 150]) {
      known(percent);
      expect(snapshot().contextPct).toBe(percent); // Rendering alone clamps values above 100.
    }
    store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "B", contextPct: 73 }));
    known();
    store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath: "/A.jsonl" }));
    expect(snapshot().contextPct).toBe(42); // First saved path is the same logical session.
    store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath: "/B.jsonl" }));
    expect(snapshot().contextPct).toBe(0);
    known();
    store.dispatch(sessionDisconnected("A"));
    expect(snapshot().contextPct).toBe(0);
    known();
    store.dispatch(sessionConnecting("A"));
    expect(snapshot().contextPct).toBe(0);
    known();
    store.dispatch(sessionRestorationStarted("A"));
    expect(snapshot().contextPct).toBe(0);
    expect(snapshot("B").contextPct).toBe(73);
    expect(snapshot("missing").contextPct).toBe(0);
  });

  it("publishes capacity-only updates, preserves lifecycle and isolates model/session replacement", () => {
    const store = createTestStore();
    for (const sessionId of ["A", "B"]) {
      store.dispatch(sessionConnecting(sessionId));
      store.dispatch(sessionConnected(sessionId));
      store.dispatch(
        sessionStatusSnapshotUpdated({
          sessionId,
          currentModel: `p/${sessionId}`,
          contextWindow: sessionId === "A" ? 100000 : 200000,
        }),
      );
    }
    const snapshot = (id: string) => selectPiSessionStatusSnapshotForSession(store.getState(), id);
    const a = snapshot("A");
    const b = snapshot("B");
    store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "A", contextWindow: 1000000 }));
    expect(snapshot("A")).not.toBe(a);
    expect(snapshot("A").contextWindow).toBe(1000000);
    expect(snapshot("B")).toBe(b);
    store.dispatch(turnRunning("A"));
    store.dispatch(
      sessionDiagnostic({ sessionId: "A", message: "retained", affectsOutcome: true }),
    );
    store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "A", currentModel: "p/unknown" }));
    expect(snapshot("A").contextWindow).toBeNull();
    expect(store.getState().piRpc.sessions.A).toMatchObject({
      isRunning: true,
      status: "running",
      error: "retained",
    });
    store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "A", currentModel: "p/A" }));
    expect(snapshot("A").contextWindow).toBeNull();
    store.dispatch(
      sessionStatusSnapshotUpdated({ sessionId: "A", currentModel: "p/A", contextWindow: 128000 }),
    );
    expect(snapshot("A").contextWindow).toBe(128000);
    expect(snapshot("B")).toBe(b);
  });

  it("clears reconnect, history/session identity and restoration values, with legacy unknown defaults", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("A"));
    expect(selectPiSessionStatusSnapshotForSession(store.getState(), "A").contextWindow).toBeNull();
    const known = () =>
      store.dispatch(
        sessionStatusSnapshotUpdated({
          sessionId: "A",
          currentModel: "p/A",
          contextWindow: 200000,
        }),
      );
    const capacity = () =>
      selectPiSessionStatusSnapshotForSession(store.getState(), "A").contextWindow;
    known();
    store.dispatch(sessionDisconnected("A"));
    expect(capacity()).toBeNull();
    known();
    store.dispatch(sessionConnecting("A"));
    expect(capacity()).toBeNull();
    known();
    store.dispatch(sessionPathUpdated({ sessionId: "A", sessionPath: "/new.jsonl" }));
    expect(capacity()).toBeNull();
    known();
    store.dispatch(activityLoaded({ sessionId: "A", entries: [], sessionPath: "/history.jsonl" }));
    expect(capacity()).toBeNull();
    known();
    store.dispatch(sessionRestorationStarted("A"));
    expect(capacity()).toBeNull();
    for (const contextWindow of [null, undefined, 0, -1, 1.5, NaN, Infinity]) {
      store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "A", contextWindow }));
      expect(capacity()).toBeNull();
    }
    expect(
      selectPiSessionStatusSnapshotForSession(store.getState(), "missing").contextWindow,
    ).toBeNull();
  });
});
