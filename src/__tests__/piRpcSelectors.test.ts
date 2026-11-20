import { describe, expect, it } from "vitest";
import { diffRecordUpserted, diffRecordsSlice } from "../store/slices/diffRecordsSlice";
import {
  sessionConnected,
  sessionConnecting,
  sessionDisconnected,
  sessionRemoved,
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
import type { DiffRecord } from "../shared/cockpitFacts";

const { diffRecordRemoved } = diffRecordsSlice.actions;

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

  describe("hydrated activity log reference stability", () => {
    const recordId = (n: number) => `pi:1:tool-${n}:/src/f${n}.ts`;
    const makeRecord = (n: number, overrides: Partial<DiffRecord> = {}): DiffRecord => ({
      id: recordId(n),
      source: "pi-rpc-tool-result-diff",
      path: `/src/f${n}.ts`,
      createdTs: 1000 + n,
      before: `old-${n}`,
      after: `new-${n}`,
      sessionId: 1,
      turnId: "turn-1",
      toolCallId: `tool-${n}`,
      toolName: "edit",
      ...overrides,
    });
    const endTool = (sessionId: string, n: number, extra: Record<string, unknown> = {}) =>
      toolUseEnded({
        sessionId,
        toolUseId: `tool-${n}`,
        content: "ok",
        isError: false,
        diffRecordId: recordId(n),
        ...extra,
      });
    const read = (store: ReturnType<typeof createTestStore>, sessionId: string | null) =>
      selectPiRpcActivityLogForSession(store.getState() as RootState, sessionId);
    const hydratedStore = (sessionIds: string[] = ["sid-1"]) => {
      const store = createTestStore();
      for (const sid of sessionIds) store.dispatch(sessionConnecting(sid));
      store.dispatch(diffRecordUpserted(makeRecord(1)));
      store.dispatch(diffRecordUpserted(makeRecord(2)));
      for (const sid of sessionIds) {
        store.dispatch(endTool(sid, 1, { toolName: "edit", filePath: "/src/f1.ts" }));
        store.dispatch(textReceived({ sessionId: sid, delta: "between" }));
        store.dispatch(endTool(sid, 2));
      }
      return store;
    };

    it("returns identical arrays and entries for the same and unrelated state", () => {
      const store = hydratedStore(["sid-1", "sid-2"]);
      const first = read(store, "sid-1");
      const firstEntries = [...first];
      expect(first.filter((e) => e.type === "tool-result" && e.diffPayload)).toHaveLength(2);

      expect(read(store, "sid-1")).toBe(first);
      store.dispatch(sessionConnected("sid-2"));
      store.dispatch(turnRunning("sid-2"));
      for (let i = 0; i < 5; i += 1) {
        store.dispatch(textReceived({ sessionId: "sid-2", delta: `chunk-${i}` }));
      }
      store.dispatch(diffRecordUpserted(makeRecord(99, { sessionId: 2 })));
      store.dispatch(diffRecordRemoved(recordId(99)));

      const after = read(store, "sid-1");
      expect(after).toBe(first);
      after.forEach((entry, index) => expect(entry).toBe(firstEntries[index]));
    });

    it("keeps both sessions stable when their reads are interleaved", () => {
      const store = hydratedStore(["sid-1", "sid-2"]);
      const a = read(store, "sid-1");
      const b = read(store, "sid-2");
      for (let i = 0; i < 3; i += 1) {
        expect(read(store, "sid-1")).toBe(a);
        expect(read(store, "sid-2")).toBe(b);
        expect(read(store, null)).toEqual([]);
      }
      expect(b).not.toBe(a);
    });

    it("keeps untouched entries on append and replaces only a changed record's entry", () => {
      const store = hydratedStore();
      const before = read(store, "sid-1");

      store.dispatch(textReceived({ sessionId: "sid-1", delta: "tail" }));
      const appended = read(store, "sid-1");
      expect(appended).not.toBe(before);
      expect(appended.length).toBeGreaterThan(before.length - 1);
      before.forEach((entry, index) => {
        if (entry.type === "tool-result") expect(appended[index]).toBe(entry);
      });

      store.dispatch(diffRecordUpserted(makeRecord(2, { after: "changed-2" })));
      const updated = read(store, "sid-1");
      expect(updated).not.toBe(appended);
      const results = (log: typeof appended) => log.filter((e) => e.type === "tool-result");
      const [r1, r2] = results(appended);
      const [u1, u2] = results(updated);
      expect(u1).toBe(r1);
      expect(u2).not.toBe(r2);
      expect((u2 as { diffPayload?: { after: string } }).diffPayload?.after).toBe("changed-2");
      expect(updated.filter((e) => e.type !== "tool-result")).toEqual(
        appended.filter((e) => e.type !== "tool-result"),
      );
    });

    it("hydrates a late-arriving record and drops hydration when the record is removed", () => {
      const store = createTestStore();
      store.dispatch(sessionConnecting("sid-1"));
      store.dispatch(endTool("sid-1", 1));
      const missing = read(store, "sid-1");
      expect(missing[0]).toMatchObject({ type: "tool-result" });
      expect((missing[0] as { diffPayload?: unknown }).diffPayload).toBeUndefined();
      expect(read(store, "sid-1")).toBe(missing);

      store.dispatch(diffRecordUpserted(makeRecord(1)));
      const arrived = read(store, "sid-1");
      expect(arrived).not.toBe(missing);
      expect(arrived[0]).toMatchObject({
        filePath: "/src/f1.ts",
        toolName: "edit",
        diffPayload: { before: "old-1", after: "new-1" },
      });
      expect(read(store, "sid-1")).toBe(arrived);

      store.dispatch(diffRecordRemoved(recordId(1)));
      const removed = read(store, "sid-1");
      expect(removed).not.toBe(arrived);
      expect((removed[0] as { diffPayload?: unknown }).diffPayload).toBeUndefined();
    });

    it("preserves inline payload precedence and nullish fallbacks", () => {
      const resultEntry = (n: number, extra: Record<string, unknown>) => ({
        type: "tool-result" as const,
        toolUseId: `tool-${n}`,
        content: "ok",
        isError: false,
        diffRecordId: recordId(n),
        ts: n,
        ...extra,
      });
      const store = createTestStore({
        piRpc: {
          sessions: {
            "sid-1": {
              sessionId: "sid-1",
              isConnected: true,
              isRunning: false,
              status: "idle",
              activeQuestion: null,
              error: null,
              activityLog: [
                resultEntry(1, {
                  diffPayload: { before: "inline-b", after: "inline-a", source: "pi-rpc" },
                }),
                resultEntry(2, { toolName: "", filePath: "" }),
                resultEntry(3, {}),
              ],
            },
          },
        },
        diffRecords: {
          byId: { [recordId(1)]: makeRecord(1), [recordId(2)]: makeRecord(2) },
          order: [recordId(1), recordId(2)],
          bySessionId: {},
          byPath: {},
        },
      });
      const log = read(store, "sid-1");
      const [inline, emptyStrings, missing] = log;
      expect(inline).toMatchObject({ diffPayload: { before: "inline-b", after: "inline-a" } });
      expect(emptyStrings).toMatchObject({
        toolName: "",
        filePath: "",
        diffPayload: { before: "old-2", after: "new-2" },
      });
      expect((missing as { diffPayload?: unknown }).diffPayload).toBeUndefined();
      expect(read(store, "sid-1")).toBe(log);
    });

    it("does not resurrect hydrated activity for a removed and recreated session id", () => {
      const store = hydratedStore();
      const first = read(store, "sid-1");
      expect(first.length).toBeGreaterThan(0);
      store.dispatch(sessionRemoved("sid-1"));
      expect(read(store, "sid-1")).toEqual([]);
      store.dispatch(sessionConnecting("sid-1"));
      expect(read(store, "sid-1")).toEqual([]);
      expect(read(store, "missing")).toEqual([]);
    });

    it("returns the raw log when no entry needs hydration", () => {
      const store = createTestStore();
      store.dispatch(sessionConnecting("sid-1"));
      store.dispatch(textReceived({ sessionId: "sid-1", delta: "hello" }));
      const raw = (store.getState() as RootState).piRpc.sessions["sid-1"].activityLog;
      expect(read(store, "sid-1")).toBe(raw);
    });
  });
});
