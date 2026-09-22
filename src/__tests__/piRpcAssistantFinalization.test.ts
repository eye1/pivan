import { describe, expect, it } from "vitest";
import {
  piRpcSlice,
  sessionConnecting,
  textReceived,
  thinkingReceived,
  thinkingEnded,
  messageFinalized,
  statusReceived,
  turnRunning,
  turnIdle,
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  userInputSent,
  activityLoaded,
  activityHydrateRefsRestored,
} from "../features/session-interaction/state/piRpcSlice";

const prefix =
  "Created E0005/T0857 — Prevent Python bytecode from widening local CI profiles\n\nScope: keep validation focused.\nChecks: no bytecode follow";
const full = `${prefix}-on widening; preserve the intended frontend profile.\n\nNext: implementation.`;
function fixture() {
  let state = piRpcSlice.reducer(undefined, sessionConnecting("s1"));
  state = piRpcSlice.reducer(state, sessionConnecting("s2"));
  const send = (action: Parameters<typeof piRpcSlice.reducer>[1]) => {
    state = piRpcSlice.reducer(state, action);
  };
  const log = () => state.sessions.s1.activityLog;
  const texts = () =>
    log()
      .filter((entry) => entry.type === "text")
      .map((entry) => entry.delta);
  const final = (text = full, messageId?: string) =>
    send(messageFinalized({ sessionId: "s1", text, messageId, appendIfMissing: true }));
  return { send, log, texts, final, state: () => state };
}

describe("assistant message finalization boundaries", () => {
  it("preserves a restored durable reference when finalization leaves its block unchanged", () => {
    const f = fixture();
    const hydrateRef = { sessionPath: "/fixture.jsonl", messageId: "m1", blockIndex: 0 };
    f.send(textReceived({ sessionId: "s1", delta: full }));
    f.send(
      activityHydrateRefsRestored({
        sessionId: "s1",
        entries: [{ type: "text", delta: full, ts: 1, hydrateRef }],
      }),
    );
    f.final(full, "m1");
    expect(f.log()[0]).toMatchObject({ type: "text", delta: full, hydrateRef });
  });
  it("does not let a replayed old identity finalize a newer stream", () => {
    const f = fixture();
    f.final("old", "m1");
    f.send(textReceived({ sessionId: "s1", delta: prefix }));
    f.final("old", "m1");
    f.send(textReceived({ sessionId: "s1", delta: " suffix" }));
    f.final(full, "m2");
    expect(f.texts()).toEqual(["old", full]);
  });

  it("treats empty authoritative content as removal and keeps finalization non-terminal", () => {
    const f = fixture();
    f.send(turnRunning("s1"));
    f.send(textReceived({ sessionId: "s1", delta: "stale" }));
    f.final("");
    expect(f.texts()).toEqual([]);
    expect(f.state().sessions.s1.isRunning).toBe(true);
  });

  it("reconciles and replays both split thinking and text without duplicate blocks", () => {
    const f = fixture();
    f.send(thinkingReceived({ sessionId: "s1", delta: "reason " }));
    f.send(textReceived({ sessionId: "s1", delta: "part " }));
    f.send(thinkingReceived({ sessionId: "s1", delta: "rest" }));
    f.send(textReceived({ sessionId: "s1", delta: "rest" }));
    const final = messageFinalized({
      sessionId: "s1",
      thinking: "reason rest",
      text: "part rest",
      appendIfMissing: true,
    });
    f.send(final);
    f.send(final);
    expect(f.texts()).toEqual(["part rest"]);
    expect(f.log().filter((entry) => entry.type === "thinking")).toMatchObject([
      { delta: "reason rest", complete: true },
    ]);
  });
  it("reconciles the T0857 partial/status/suffix sequence to one complete response", () => {
    const f = fixture();
    f.send(textReceived({ sessionId: "s1", delta: prefix }));
    f.send(statusReceived({ sessionId: "s1", status: "Queue updated", running: true }));
    f.send(textReceived({ sessionId: "s1", delta: full.slice(prefix.length) }));
    expect(f.texts().join("")).toBe(full);
    f.final();
    f.send(turnIdle("s1"));
    expect(f.texts()).toEqual([full]);
    expect(f.log().filter((entry) => entry.type === "status")).toHaveLength(1);
  });

  it("preserves interleaved thinking and tool argument activity while replacing non-prefix final content", () => {
    const f = fixture();
    f.send(turnRunning("s1"));
    f.send(textReceived({ sessionId: "s1", delta: prefix }));
    f.send(thinkingReceived({ sessionId: "s1", delta: "reason" }));
    f.send(thinkingEnded("s1"));
    f.send(toolCallUpdate({ sessionId: "s1", id: "tool", name: "read", input: "{}" }));
    f.send(textReceived({ sessionId: "s1", delta: " suffix" }));
    f.final("Authoritative correction", "m1");
    expect(f.texts()).toEqual(["Authoritative correction"]);
    expect(f.log().map((entry) => entry.type)).toEqual(["text", "thinking", "tool-call-streaming"]);
  });

  it("preserves separate streamed messages, including identical text within one turn", () => {
    const f = fixture();
    for (let i = 0; i < 2; i++) {
      f.send(textReceived({ sessionId: "s1", delta: "same" }));
      f.final("same", `m${i}`);
    }
    expect(f.texts()).toEqual(["same", "same"]);
  });

  it("adds missing-stream messages once per identity without overwriting earlier messages", () => {
    const f = fixture();
    f.final("same", "m1");
    f.final("same", "m1");
    f.final("same", "m2");
    f.final("different", "m3");
    expect(f.texts()).toEqual(["same", "same", "different"]);
  });

  it("makes immediate anonymous finalization replay idempotent but preserves a new stream", () => {
    const f = fixture();
    f.final();
    f.final();
    f.send(textReceived({ sessionId: "s1", delta: prefix }));
    f.final();
    expect(f.texts()).toEqual([full, full]);
  });

  it("does not cross tool execution, user input, or session boundaries", () => {
    const f = fixture();
    f.send(turnRunning("s1"));
    f.send(textReceived({ sessionId: "s1", delta: "before tool" }));
    f.send(toolUseStarted({ sessionId: "s1", id: "tool", name: "read", input: {} }));
    f.send(toolUseEnded({ sessionId: "s1", toolUseId: "tool", content: "ok", isError: false }));
    f.final("after tool", "m2");
    f.send(userInputSent({ sessionId: "s1", text: "again" }));
    f.final("after tool", "m3");
    f.send(textReceived({ sessionId: "s2", delta: "other session" }));
    expect(f.texts()).toEqual(["before tool", "after tool", "after tool"]);
    expect(f.state().sessions.s2.activityLog).toMatchObject([
      { type: "text", delta: "other session" },
    ]);
  });

  it("reconciles compacted stream fragments without deleting neighboring activity", () => {
    const f = fixture();
    f.send(textReceived({ sessionId: "s1", delta: prefix }));
    for (let i = 0; i < 205; i++)
      f.send(statusReceived({ sessionId: "s1", status: `progress ${i}` }));
    f.send(textReceived({ sessionId: "s1", delta: "suffix" }));
    f.final();
    expect(f.texts()).toEqual([full]);
    expect(
      f.log().filter((entry) => entry.type === "compact" && entry.originalType === "text"),
    ).toHaveLength(0);
    expect(f.log()).toHaveLength(206);
  });

  it("keeps durable raw messages separate and preserves T0790 compact identity overlap", () => {
    const f = fixture();
    f.send(
      activityLoaded({
        sessionId: "s1",
        entries: [
          {
            type: "text",
            delta: "older",
            ts: 1,
            hydrateRef: { sessionPath: "/fixture.jsonl", messageId: "older" },
          },
          {
            type: "compact",
            id: "final",
            title: "Assistant",
            originalType: "text",
            ts: 2,
            hydrateRef: { sessionPath: "/fixture.jsonl", messageId: "m1" },
          },
        ],
      }),
    );
    f.final(full, "m1");
    expect(f.texts()).toEqual(["older"]);
    expect(f.log()).toHaveLength(2);
    f.final("next", "m2");
    expect(f.texts()).toEqual(["older", "next"]);
  });
});
