import { describe, expect, it } from "vitest";
import { diffRecordUpserted } from "../store/slices/diffRecordsSlice";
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
  it("hydrates tool-result diff payloads from canonical diff records", () => {
    const store = createTestStore();
    store.dispatch(sessionConnecting("sid-1"));
    store.dispatch(
      diffRecordUpserted({
        id: "pi:1:tool-1:/src/a.ts",
        source: "pi-rpc-tool-result-diff",
        path: "/src/a.ts",
        createdTs: 1000,
        before: "old",
        after: "new",
        sessionId: 1,
        turnId: "turn-1",
        toolCallId: "tool-1",
        toolName: "edit",
      }),
    );
    store.dispatch(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "/src/a.ts",
        diffRecordId: "pi:1:tool-1:/src/a.ts",
      }),
    );

    const [entry] = selectPiRpcActivityLogForSession(store.getState() as RootState, "sid-1");

    expect(entry.type).toBe("tool-result");
    expect(entry).toMatchObject({
      diffRecordId: "pi:1:tool-1:/src/a.ts",
      diffPayload: {
        before: "old",
        after: "new",
        source: "pi-rpc-tool-result-diff",
        toolCallId: "tool-1",
        toolName: "edit",
      },
    });
  });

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
});
