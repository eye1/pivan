import { configureStore } from "@reduxjs/toolkit";
import { describe, expect, it } from "vitest";
import {
  piRpcSlice,
  sessionConnecting,
  sessionRemoved,
  toolOutputUpdated,
  toolUseEnded,
  turnRunning,
  turnIdle,
} from "../features/session-interaction/state/piRpcSlice";

function fixture() {
  const store = configureStore({ reducer: piRpcSlice.reducer });
  const connect = (sessionId: string) => {
    store.dispatch(sessionConnecting(sessionId));
    store.dispatch(turnRunning(sessionId));
  };
  connect("s1");
  connect("s2");
  const update = (sessionId: string, toolUseId: string, content: string, emptyPartial?: boolean) =>
    store.dispatch(toolOutputUpdated({ sessionId, toolUseId, content, emptyPartial }));
  const entry = (sessionId = "s1", toolUseId = "a") =>
    store
      .getState()
      .sessions[sessionId].activityLog.find(
        (item) => item.type === "tool-output-streaming" && item.toolUseId === toolUseId,
      );
  return { store, connect, update, entry };
}

const empty = '{\n  "content": []\n}';

describe("temporary empty tool-output retention", () => {
  it("isolates parallel tools and sessions, then releases fallback when output returns", () => {
    const { update, entry } = fixture();
    update("s1", "a", "first output");
    update("s1", "b", empty, true);
    update("s2", "a", empty, true);
    for (let i = 0; i < 5; i++) update("s1", "a", empty, true);
    expect(entry()).toMatchObject({ content: empty, sessionContent: "first output" });
    expect(entry("s1", "b")).toMatchObject({ content: empty, sessionContent: "" });
    expect(entry("s2", "a")).toMatchObject({ content: empty, sessionContent: "" });
    update("s1", "a", "next output");
    expect(entry()).toMatchObject({ content: "next output" });
    expect(entry()).not.toHaveProperty("sessionContent");
  });

  it("retains only the existing bounded preview and never guesses provenance from JSON", () => {
    const { update, entry } = fixture();
    const large = "x".repeat(100_000);
    update("s1", "a", large);
    const before = entry();
    if (before?.type !== "tool-output-streaming") throw new Error("Missing output");
    expect(before.content.length).toBeLessThan(large.length);
    update("s1", "a", empty, true);
    expect(entry()).toMatchObject({ content: empty, sessionContent: before.content });
    update("s1", "a", empty);
    expect(entry()).not.toHaveProperty("sessionContent");
    expect(entry()).toMatchObject({ content: empty });
  });

  it.each([false, true])(
    "clears retention on completion (error=%s), preserving final empty content",
    (isError) => {
      const { store, update, entry } = fixture();
      update("s1", "a", "old output");
      update("s1", "a", empty, true);
      store.dispatch(toolUseEnded({ sessionId: "s1", toolUseId: "a", content: "", isError }));
      expect(entry()).toBeUndefined();
      expect(store.getState().sessions.s1.activityLog.slice(-1)[0]).toMatchObject({
        type: "tool-result",
        content: "",
        isError,
      });
      update("s1", "a", empty, true);
      expect(entry()).toMatchObject({ sessionContent: "" });
    },
  );

  it("does not leak retained output through session removal/reconnection or idle updates", () => {
    const { store, connect, update, entry } = fixture();
    update("s1", "a", "old output");
    update("s1", "a", empty, true);
    store.dispatch(sessionRemoved("s1"));
    connect("s1");
    update("s1", "a", empty, true);
    expect(entry()).toMatchObject({ sessionContent: "" });
    store.dispatch(turnIdle("s1"));
    const before = entry();
    update("s1", "a", "late output");
    expect(entry()).toBe(before);
  });
});
