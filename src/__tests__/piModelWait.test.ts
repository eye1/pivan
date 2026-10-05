import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories/store";
import {
  activityLoaded,
  clearActivity,
  compactionEnded,
  compactionStarted,
  messageFinalized,
  questionAnswered,
  questionReceived,
  responsePhaseChanged,
  sessionConnected,
  sessionConnecting,
  sessionDisconnected,
  sessionError,
  sessionRemoved,
  textReceived,
  thinkingReceived,
  toolCallUpdate,
  toolOutputUpdated,
  toolUseEnded,
  toolUseStarted,
  turnAborted,
  turnIdle,
  turnRunning,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiSessionStatusSnapshotForSession } from "../features/session-interaction/state/piRpcSelectors";

function fixture() {
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  store.dispatch(sessionConnected("s1"));
  const snapshot = () => selectPiSessionStatusSnapshotForSession(store.getState(), "s1");
  const wait = () => snapshot().waitingForModel;
  const start = () => {
    store.dispatch(turnRunning("s1"));
    store.dispatch(responsePhaseChanged({ sessionId: "s1", phase: "started" }));
  };
  const tool = (id: string) =>
    store.dispatch(toolUseStarted({ sessionId: "s1", id, name: "bash", input: {} }));
  const result = (id: string, isError = false) =>
    store.dispatch(toolUseEnded({ sessionId: "s1", toolUseId: id, content: "", isError }));
  return { store, snapshot, wait, start, tool, result };
}

describe("live model-wait projection", () => {
  it("defaults unknown/history to false, preserves live facts through clear/reload, and isolates sessions", () => {
    const f = fixture();
    expect(f.wait()).toBe(false);
    f.store.dispatch(turnRunning("s1"));
    expect(f.wait()).toBe(false);
    f.store.dispatch(
      activityLoaded({ sessionId: "s1", entries: [{ type: "text", delta: "old", ts: 1 }] }),
    );
    expect(f.wait()).toBe(false);
    f.start();
    expect(f.wait()).toBe(true);
    f.store.dispatch(clearActivity("s1"));
    f.store.dispatch(activityLoaded({ sessionId: "s1", entries: [] }));
    expect(f.wait()).toBe(true);
    expect(
      selectPiSessionStatusSnapshotForSession(f.store.getState(), "other").waitingForModel,
    ).not.toBe(true);
    expect(
      selectPiSessionStatusSnapshotForSession(f.store.getState(), null).waitingForModel,
    ).not.toBe(true);
  });

  it.each(["text", "thinking", "arguments", "hidden-thinking"])(
    "keeps %s streaming across silence/duplicate starts and updates snapshot identity only on visible changes",
    (kind) => {
      const f = fixture();
      f.start();
      const waiting = f.snapshot();
      f.start();
      expect(f.snapshot()).toBe(waiting);
      if (kind === "text") f.store.dispatch(textReceived({ sessionId: "s1", delta: "hi" }));
      if (kind === "thinking")
        f.store.dispatch(thinkingReceived({ sessionId: "s1", delta: "hmm" }));
      if (kind === "arguments")
        f.store.dispatch(toolCallUpdate({ sessionId: "s1", id: "a", name: "bash", input: "" }));
      if (kind === "hidden-thinking")
        f.store.dispatch(responsePhaseChanged({ sessionId: "s1", phase: "output" }));
      expect(f.wait()).toBe(false);
      expect(f.snapshot()).not.toBe(waiting);
      const streaming = f.snapshot();
      f.start();
      expect(f.snapshot()).toBe(streaming);
      f.store.dispatch(messageFinalized({ sessionId: "s1", text: "final-only" }));
      expect(f.wait()).toBe(false);
      f.store.dispatch(responsePhaseChanged({ sessionId: "s1", phase: "started" }));
      expect(f.wait()).toBe(true);
    },
  );

  it("tracks parallel exact identities, empty output and errors; duplicate/foreign results cannot override streaming", () => {
    const f = fixture();
    f.start();
    f.tool("a");
    f.tool("b");
    f.start();
    expect(f.wait()).toBe(false);
    f.store.dispatch(
      toolOutputUpdated({ sessionId: "s1", toolUseId: "a", content: "", emptyPartial: true }),
    );
    f.result("a");
    f.result("a");
    f.result("unknown");
    expect(f.wait()).toBe(false);
    f.result("b", true);
    expect(f.wait()).toBe(true);
    f.tool("a"); // duplicate completed start must not revive execution
    expect(f.wait()).toBe(true);
    f.store.dispatch(textReceived({ sessionId: "s1", delta: "next" }));
    f.result("b");
    expect(f.wait()).toBe(false);
  });

  it("excludes questions, compaction, retry/unknown progress and completion-only settlement", () => {
    const f = fixture();
    f.start();
    f.store.dispatch(questionReceived({ sessionId: "s1", id: "q", method: "confirm" }));
    f.start();
    expect(f.wait()).toBe(false);
    f.store.dispatch(questionAnswered({ sessionId: "s1", id: "q" }));
    expect(f.wait()).toBe(true);
    f.store.dispatch(compactionStarted({ sessionId: "s1", reason: "auto" }));
    f.start();
    expect(f.wait()).toBe(false);
    f.store.dispatch(compactionEnded({ sessionId: "s1", reason: "auto", willRetry: true }));
    expect(f.wait()).toBe(false);
    f.start();
    expect(f.wait()).toBe(true);
    f.store.dispatch(responsePhaseChanged({ sessionId: "s1", phase: "paused" }));
    f.tool("retry-tool");
    f.store.dispatch(responsePhaseChanged({ sessionId: "s1", phase: "ended" }));
    f.store.dispatch(messageFinalized({ sessionId: "s1", text: "failed attempt" }));
    f.result("retry-tool");
    expect(f.wait()).toBe(false);
    f.start();
    expect(f.wait()).toBe(true);
    f.store.dispatch(responsePhaseChanged({ sessionId: "s1", phase: "ended" }));
    expect(f.wait()).toBe(false);
  });

  it.each(["idle", "abort", "error", "disconnect", "remove", "reconnect", "compaction-abort"])(
    "%s cleanup dominates late results, starts, output and history",
    (terminal) => {
      const f = fixture();
      f.start();
      f.tool("a");
      if (terminal === "idle") f.store.dispatch(turnIdle("s1"));
      if (terminal === "abort") f.store.dispatch(turnAborted("s1"));
      if (terminal === "error")
        f.store.dispatch(sessionError({ sessionId: "s1", message: "failed" }));
      if (terminal === "disconnect") f.store.dispatch(sessionDisconnected("s1"));
      if (terminal === "remove") f.store.dispatch(sessionRemoved("s1"));
      if (terminal === "reconnect") f.store.dispatch(sessionConnecting("s1"));
      if (terminal === "compaction-abort")
        f.store.dispatch(compactionEnded({ sessionId: "s1", reason: "auto", aborted: true }));
      f.result("a");
      f.store.dispatch(responsePhaseChanged({ sessionId: "s1", phase: "started" }));
      f.store.dispatch(textReceived({ sessionId: "s1", delta: "late" }));
      f.store.dispatch(activityLoaded({ sessionId: "s1", entries: [] }));
      expect(f.wait()).not.toBe(true);
    },
  );
});
