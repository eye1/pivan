import { afterEach, describe, expect, it, vi } from "vitest";
import { piRpcSlice as slice } from "../features/session-interaction/state/piRpcSlice";
import type { PiRpcState } from "../features/session-interaction/state/piRpcSlice";
import type { PiSessionActivityRange } from "../shared/piActivity";
import { deriveSessionRangeElapsed } from "../shared/piSessionStatus";

const a = slice.actions;
const path = "/authored/session.jsonl";
const first = Date.parse("2026-11-03T19:22:49.236Z");
const last = Date.parse("2026-11-04T10:33:16.023Z");
const range = (changes: Partial<PiSessionActivityRange> = {}): PiSessionActivityRange => ({
  sessionId: "saved",
  stopMessageId: null,
  complete: true,
  startMs: first,
  endMs: last,
  activityCount: 2400,
  ...changes,
});
function fixture() {
  let state: PiRpcState = slice.reducer(undefined, a.sessionConnecting("rpc"));
  const dispatch = (action: Parameters<typeof slice.reducer>[1]) => {
    state = slice.reducer(state, action);
  };
  dispatch(a.sessionConnected("rpc"));
  dispatch(a.sessionPathUpdated({ sessionId: "rpc", sessionPath: path }));
  const request = (id = "load", stopMessageId?: string) =>
    dispatch(
      a.activityHistoryRequested({
        sessionId: "rpc",
        sessionPath: path,
        requestId: id,
        stopMessageId,
      }),
    );
  const publish = (
    value: PiSessionActivityRange | null | undefined = range(),
    requestId = "load",
  ) =>
    dispatch(
      a.activityLoaded({
        sessionId: "rpc",
        sessionPath: path,
        requestId,
        activityRange: value,
        entries: [
          { type: "user-input", text: "bounded tail", ts: last - 7_308_984 },
          { type: "text", delta: "last", ts: last },
        ],
      }),
    );
  return { dispatch, request, publish, session: () => state.sessions.rpc };
}
afterEach(() => vi.restoreAllMocks());

describe("complete applicable session activity range", () => {
  it("reproduces exact incident arithmetic independently of the bounded tail", () => {
    const f = fixture();
    f.request();
    f.publish();
    expect(last - first).toBe(54_626_787);
    expect(last - 7_308_984 - first).toBe(47_317_803);
    expect(deriveSessionRangeElapsed(f.session().activityRange)).toEqual({
      ms: 54_626_787,
      label: "15h 10m",
    });
    expect(f.session().activityLog).toHaveLength(2);
  });
  it.each([0, 2 * 60 * 60 * 1000, (25 * 60 + 1) * 60 * 1000])(
    "supports zero, overnight and unbounded-hour spans: %i",
    (ms) => {
      expect(deriveSessionRangeElapsed(range({ endMs: first + ms }))).toEqual({
        ms,
        label: ms === 0 ? "0s" : ms === 7_200_000 ? "2h 00m" : "25h 01m",
      });
    },
  );
  it.each([
    undefined,
    null,
    range({ complete: false }),
    range({ activityCount: 1 }),
    range({ startMs: -1 }),
    range({ endMs: Number.NaN }),
    range({ endMs: Number.POSITIVE_INFINITY }),
    range({ endMs: first - 1 }),
    range({ endMs: Number.MAX_SAFE_INTEGER + 1 }),
  ])("keeps unavailable/invalid/partial metadata honest", (value) => {
    expect(deriveSessionRangeElapsed(value)).toBeNull();
  });
  it("does not infer complete elapsed from legacy bounded display entries", () => {
    const f = fixture();
    f.request();
    f.dispatch(
      a.activityLoaded({
        sessionId: "rpc",
        sessionPath: path,
        requestId: "load",
        entries: [
          { type: "text", delta: "first", ts: first },
          { type: "text", delta: "last", ts: last },
        ],
      }),
    );
    expect(deriveSessionRangeElapsed(f.session().activityRange)).toBeNull();
    vi.spyOn(Date, "now").mockReturnValue(last + 1000);
    f.dispatch(a.textReceived({ sessionId: "rpc", delta: "new" }));
    expect(deriveSessionRangeElapsed(f.session().activityRange)).toBeNull();
  });
  it("preserves the start across presentation clear and advances stream/tool mutation boundaries", () => {
    const f = fixture();
    f.request();
    f.publish();
    f.dispatch(a.clearActivity("rpc"));
    f.dispatch(a.turnRunning("rpc"));
    const clock = vi.spyOn(Date, "now").mockReturnValue(last + 1000);
    f.dispatch(a.textReceived({ sessionId: "rpc", delta: "first" }));
    clock.mockReturnValue(last + 2000);
    f.dispatch(a.textReceived({ sessionId: "rpc", delta: "second" }));
    expect(f.session().activityLog).toHaveLength(1);
    expect(f.session().activityRange?.endMs).toBe(last + 2000);
    f.dispatch(a.toolCallUpdate({ sessionId: "rpc", id: "tool", name: "bash", input: "a" }));
    clock.mockReturnValue(last + 3000);
    f.dispatch(a.toolCallUpdate({ sessionId: "rpc", id: "tool", name: "bash", input: "ab" }));
    f.dispatch(a.toolOutputUpdated({ sessionId: "rpc", toolUseId: "tool", content: "one" }));
    clock.mockReturnValue(last + 4000);
    f.dispatch(a.toolOutputUpdated({ sessionId: "rpc", toolUseId: "tool", content: "two" }));
    expect(f.session().activityRange?.startMs).toBe(first);
    expect(f.session().activityRange?.endMs).toBe(last + 4000);
    const timing = f.session().sessionTiming;
    f.request("reload");
    f.publish(range(), "reload");
    expect(f.session().sessionTiming).toEqual(timing);
  });
  it("merges only same-identity accepted live activity after the read began", () => {
    const f = fixture();
    f.request();
    f.publish();
    vi.spyOn(Date, "now").mockReturnValue(last + 5000);
    f.request("reload");
    f.dispatch(a.userInputSent({ sessionId: "rpc", text: "live during read" }));
    f.publish(range(), "reload");
    expect(f.session().activityRange?.endMs).toBe(last + 5000);
    f.request("replace");
    f.dispatch(a.userInputSent({ sessionId: "rpc", text: "old identity" }));
    f.publish(range({ sessionId: "replacement", startMs: 1000, endMs: 2000 }), "replace");
    expect(f.session().activityRange?.endMs).toBe(2000);
    expect(f.session().activityRange?.startMs).toBe(1000);
  });
  it("excludes pre-read connection-shell noise and keeps first path association", () => {
    const f = fixture();
    expect(f.session().activityRange).toBeUndefined();
    vi.spyOn(Date, "now").mockReturnValue(last + 5000);
    f.dispatch(a.userInputSent({ sessionId: "rpc", text: "shell activity" }));
    f.request();
    f.publish();
    expect(f.session().activityRange?.endMs).toBe(last);
    const state = slice.reducer(undefined, a.sessionConnecting("fresh"));
    const started = slice.reducer(state, a.userInputSent({ sessionId: "fresh", text: "first" }));
    const associated = slice.reducer(
      started,
      a.sessionPathUpdated({ sessionId: "fresh", sessionPath: path }),
    );
    expect(associated.sessions.fresh.activityRange?.startMs).toBe(last + 5000);
  });
  it("rejects superseded requests, path ABA, reconnect, removal and runtime same-path replacement", () => {
    for (const invalidate of [
      (f: ReturnType<typeof fixture>) => f.request("newer"),
      (f: ReturnType<typeof fixture>) => {
        f.dispatch(a.sessionPathUpdated({ sessionId: "rpc", sessionPath: "/other" }));
        f.dispatch(a.sessionPathUpdated({ sessionId: "rpc", sessionPath: path }));
      },
      (f: ReturnType<typeof fixture>) => f.dispatch(a.sessionConnecting("rpc")),
      (f: ReturnType<typeof fixture>) => {
        f.dispatch(a.sessionRemoved("rpc"));
        f.dispatch(a.sessionConnecting("rpc"));
      },
      (f: ReturnType<typeof fixture>) => {
        f.dispatch(
          a.sessionPathUpdated({ sessionId: "rpc", sessionPath: path, savedSessionId: "saved" }),
        );
        f.dispatch(
          a.sessionPathUpdated({ sessionId: "rpc", sessionPath: path, savedSessionId: "new" }),
        );
      },
    ]) {
      const f = fixture();
      f.request();
      invalidate(f);
      f.publish();
      expect(f.session().activityLog).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ text: "bounded tail" })]),
      );
      expect(deriveSessionRangeElapsed(f.session().activityRange)).toBeNull();
    }
  });
  it("rejects a foreign cutoff and never carries the parent span into a fork/new identity", () => {
    const f = fixture();
    f.request("cut", "m1");
    f.publish(range(), "cut");
    expect(f.session().activityRange).toBeUndefined();
    f.publish(range({ stopMessageId: "m1", endMs: first + 1000 }), "cut");
    expect(f.session().activityRange?.endMs).toBe(first + 1000);
    f.dispatch(a.clearActivity({ sessionId: "rpc", identityChanged: true }));
    expect(f.session().activityRange).toBeUndefined();
    expect(f.session().activityLog).toEqual([]);
    f.request();
    f.publish(range({ sessionId: "fork", startMs: 1000, endMs: 3000 }));
    expect(deriveSessionRangeElapsed(f.session().activityRange)?.ms).toBe(2000);
  });
});
