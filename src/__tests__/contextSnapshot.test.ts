import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContextSnapshot } from "../features/session-interaction/application/contextSnapshot";
import type { ContextComposition } from "../shared/contextComposition";

function setup() {
  const reads: { command: string; id: string }[] = [];
  const values: ContextComposition[] = [];
  let sequence = 0;
  const send = vi.fn(async (command: string, id: string) => {
    reads.push({ command, id });
  });
  const controller = createContextSnapshot({
    send,
    publish: (value) => values.push(value),
    requestId: () => String(++sequence),
    now: Date.now,
    timeout: (callback, delay) => setTimeout(callback, delay),
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  });
  const state = {
    sessionId: "logical",
    sessionFile: "/fixture/a",
    model: { provider: "fixture", id: "model", contextWindow: 100000 },
    messageCount: 2,
    isCompacting: false,
  };
  const reply = (request: (typeof reads)[number], data: unknown, success = true) =>
    controller.response({
      sessionId: "rpc",
      command: request.command,
      responseId: request.id,
      data,
      success,
    });
  const usage = {
    sessionId: "logical",
    sessionFile: "/fixture/a",
    contextUsage: { tokens: 25000, contextWindow: 100000 },
  };
  const messages = { messages: [{ role: "user", content: "hello" }] };
  const begin = () => {
    controller.refresh();
    vi.advanceTimersByTime(150);
    reply(reads[0], state);
  };
  return { controller, reads, values, send, state, usage, messages, reply, begin };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("finite correlated current-context snapshots", () => {
  it.each([true, false])(
    "accepts reordered stats/messages with confirming identity (statsFirst=%s)",
    (statsFirst) => {
      const s = setup();
      s.begin();
      expect(s.reads.map((r) => r.command)).toEqual([
        "get_state",
        "get_messages",
        "get_session_stats",
      ]);
      for (const index of statsFirst ? [2, 1] : [1, 2])
        s.reply(s.reads[index], index === 1 ? s.messages : s.usage);
      expect(s.values.at(-1)?.state).not.toBe("known");
      s.reply(s.reads[3], s.state);
      expect(s.values.at(-1)).toMatchObject({ state: "known", capacity: 100000, occupied: 25000 });
      expect(JSON.stringify(s.values)).not.toContain("hello");
      s.controller.dispose();
    },
  );
  it("rejects uncorrelated, late and mismatched identities without retry polling", () => {
    const s = setup();
    s.begin();
    s.reply({ command: "get_messages", id: "other" }, s.messages);
    expect(s.reads).toHaveLength(3);
    s.reply(s.reads[2], { ...s.usage, sessionId: "other" });
    s.reply(s.reads[1], s.messages);
    vi.advanceTimersByTime(30000);
    expect(s.values.at(-1)).toMatchObject({ state: "unavailable" });
    expect(s.reads).toHaveLength(3);
  });
  it("invalidates known composition on an ordinary changed state observation", () => {
    const s = setup();
    s.begin();
    s.reply(s.reads[1], s.messages);
    s.reply(s.reads[2], s.usage);
    s.reply(s.reads[3], s.state);
    expect(s.values.at(-1)?.state).toBe("known");
    s.reply({ command: "get_state", id: "ordinary" }, { ...s.state, messageCount: 3 });
    expect(s.values.at(-1)?.state).toBe("stale");
    vi.advanceTimersByTime(2000);
    expect(s.reads).toHaveLength(5);
    s.controller.dispose();
  });

  it("discards model/session/count change between separate reads", () => {
    for (const patch of [
      { messageCount: 3 },
      { sessionId: "other" },
      { sessionFile: "/fixture/b" },
      { model: { provider: "fixture", id: "new", contextWindow: 200000 } },
      { isCompacting: true },
    ]) {
      const s = setup();
      s.begin();
      s.reply(s.reads[1], s.messages);
      s.reply(s.reads[2], s.usage);
      s.reply(s.reads[3], { ...s.state, ...patch });
      expect(s.values.at(-1)).toMatchObject({
        state: "unavailable",
        reason: "inconsistent-snapshot",
      });
      s.controller.dispose();
    }
  });
  it("coalesces boundaries and invalidates a batch on streamed activity, including ABA", () => {
    const s = setup();
    s.begin();
    s.controller.refresh();
    s.controller.refresh();
    s.reply(s.reads[1], s.messages); // releases obsolete batch and schedules one successor
    s.reply(s.reads[2], s.usage);
    vi.advanceTimersByTime(2000);
    expect(s.reads).toHaveLength(4);
    s.reply(s.reads[3], s.state);
    s.reply(s.reads[4], s.messages);
    s.controller.invalidate();
    s.controller.invalidate();
    s.reply(s.reads[5], s.usage);
    expect(s.values.some((v) => v.state === "known")).toBe(false);
    vi.advanceTimersByTime(30000);
    expect(s.reads).toHaveLength(6);
  });
  it.each([null, -1, NaN])(
    "keeps invalid/null post-compaction usage unavailable (%s)",
    (tokens) => {
      const s = setup();
      s.begin();
      s.reply(s.reads[2], { ...s.usage, contextUsage: { tokens, contextWindow: 100000 } });
      expect(s.values.at(-1)?.state).toBe("unavailable");
    },
  );
  it("makes contradictory zero unavailable and confirmed empty zero known", () => {
    for (const messages of [[], [{ role: "user", content: "present" }]]) {
      const s = setup();
      s.begin();
      s.reply(s.reads[1], { messages });
      s.reply(s.reads[2], { ...s.usage, contextUsage: { tokens: 0, contextWindow: 100000 } });
      s.reply(s.reads[3], s.state);
      expect(s.values.at(-1)?.state).toBe(messages.length ? "unavailable" : "known");
    }
  });
  it("stops on failure/deadline and resumes only at an explicit boundary", async () => {
    const s = setup();
    s.controller.refresh();
    vi.advanceTimersByTime(5150);
    expect(s.values.at(-1)).toMatchObject({ reason: "snapshot-timeout" });
    vi.advanceTimersByTime(30000);
    expect(s.reads).toHaveLength(1);
    s.controller.refresh();
    vi.advanceTimersByTime(150);
    s.reply(s.reads[1], null, false);
    expect(s.values.at(-1)).toMatchObject({ reason: "read-failed" });
    s.send.mockRejectedValueOnce(new Error("unavailable"));
    s.controller.refresh();
    vi.advanceTimersByTime(2000);
    await Promise.resolve();
    expect(s.values.at(-1)).toMatchObject({ reason: "send-failed" });
  });
  it("bounds sustained boundaries without postponing demand and never polls idle", () => {
    const s = setup();
    const complete = () => {
      const start = s.reads.length - 1;
      s.reply(s.reads[start], s.state);
      s.reply(s.reads[start + 1], s.messages);
      s.reply(s.reads[start + 2], s.usage);
      s.reply(s.reads[start + 3], s.state);
    };
    s.controller.refresh();
    vi.advanceTimersByTime(150);
    complete();
    for (let i = 0; i < 100; i++) {
      s.controller.refresh();
      vi.advanceTimersByTime(100);
      if (s.reads.at(-1)?.command === "get_state" && s.values.at(-1)?.state === "updating")
        complete();
    }
    expect(s.reads.filter((r) => r.command === "get_messages")).toHaveLength(6);
    vi.advanceTimersByTime(2000);
    if (s.values.at(-1)?.state === "updating") complete();
    const count = s.reads.length;
    vi.advanceTimersByTime(60000);
    expect(s.reads).toHaveLength(count);
    for (let i = 0; i < 100; i++) s.controller.invalidate();
    vi.advanceTimersByTime(10000);
    expect(s.reads).toHaveLength(count);
  });
  it("keeps only one in-flight batch and one trailing demand, suspended work cannot read", () => {
    const s = setup();
    s.begin();
    for (let i = 0; i < 100; i++) {
      s.controller.refresh();
      vi.advanceTimersByTime(10);
    }
    expect(s.reads).toHaveLength(3);
    vi.advanceTimersByTime(4000);
    expect(s.values.at(-1)?.state).toBe("unavailable");
    vi.advanceTimersByTime(150);
    expect(s.reads).toHaveLength(4);
    s.controller.suspend();
    s.reply(s.reads[3], s.state);
    vi.advanceTimersByTime(30000);
    expect(s.reads).toHaveLength(4);
    s.controller.refresh();
    vi.advanceTimersByTime(150);
    expect(s.reads).toHaveLength(5);
  });
  it("dedupes ordinary state observations and clears hard target identity only", () => {
    const s = setup();
    s.begin();
    s.reply(s.reads[1], s.messages);
    s.reply(s.reads[2], s.usage);
    s.reply(s.reads[3], s.state);
    for (let i = 0; i < 20; i++) s.reply({ command: "get_state", id: "ordinary" }, s.state);
    vi.advanceTimersByTime(5000);
    expect(s.reads).toHaveLength(4);
    s.reply({ command: "get_state", id: "ordinary" }, { ...s.state, sessionId: "other" });
    expect(s.values.some((v) => v.reason === "identity-changed")).toBe(true);
  });
  it("disposal releases pending work and late reads cannot publish", () => {
    const s = setup();
    s.begin();
    s.controller.dispose();
    const count = s.values.length;
    s.reply(s.reads[1], s.messages);
    s.reply(s.reads[2], s.usage);
    s.controller.refresh();
    vi.advanceTimersByTime(30000);
    expect(s.values).toHaveLength(count);
    expect(s.reads).toHaveLength(3);
  });
});
