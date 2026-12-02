import { describe, expect, it } from "vitest";
import {
  sessionConnected,
  sessionConnecting,
  sessionDisconnected,
  textReceived,
  toolUseEnded,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import {
  selectPiRpcActivityLogForSession,
  selectPiStatuses,
} from "../features/session-interaction/state/piRpcSelectors";
import { createTestStore } from "./factories/store";
import type { RootState } from "../store/store";

describe("piRpcSelectors", () => {
  it("keeps the status map reference stable during streaming activity updates", () => {
    const store = createTestStore();

    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnected("sid-1"));
    store.dispatch(turnRunning("sid-1"));

    const before = selectPiStatuses(store.getState());

    for (let i = 0; i < 50; i += 1) {
      store.dispatch(textReceived({ sessionId: "sid-1", delta: `chunk-${i}` }));
    }

    const after = selectPiStatuses(store.getState());

    expect(after).toBe(before);
    expect(after).toEqual({ "sid-1": "running" });
  });

  it("returns a new status map when a session status actually changes", () => {
    const store = createTestStore();

    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(sessionConnected("sid-1"));
    const before = selectPiStatuses(store.getState());

    store.dispatch(sessionDisconnected("sid-1"));
    const after = selectPiStatuses(store.getState());

    expect(after).not.toBe(before);
    expect(after).toEqual({ "sid-1": "disconnected" });
  });

  it("returns the raw activity log, with inline diff payloads, unchanged", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "/src/a.ts",
        diffPayload: { before: "old", after: "new", source: "pi-rpc-tool-result-diff" },
      }),
    );
    const raw = (store.getState() as RootState).piRpc.sessions["sid-1"].activityLog;
    const log = selectPiRpcActivityLogForSession(store.getState() as RootState, "sid-1");
    expect(log).toBe(raw);
    expect(log[0]).toMatchObject({
      type: "tool-result",
      toolName: "edit",
      filePath: "/src/a.ts",
      diffPayload: { before: "old", after: "new" },
    });
    expect(selectPiRpcActivityLogForSession(store.getState() as RootState, null)).toEqual([]);
    expect(selectPiRpcActivityLogForSession(store.getState() as RootState, "missing")).toEqual([]);
  });
});
