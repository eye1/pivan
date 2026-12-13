import { afterEach, describe, expect, it, vi } from "vitest";
import { projectSessionTiming } from "../shared/piSessionTiming";
import { measurementFixture } from "./factories/piResponseMeasurement";
import { sessionWorkflowFixture } from "./factories/sessionEventAdapterHarness";

afterEach(() => vi.restoreAllMocks());

async function timingFixture(mode: "foreground" | "background" = "foreground") {
  const f = sessionWorkflowFixture();
  f.clock.time = 0;
  f.clock.flushDelay = mode === "foreground" ? 16 : 250;
  vi.spyOn(Date, "now").mockImplementation(f.clock.now);
  const workflow = f.start();
  await workflow.ready;
  f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
  f.handlers.handleAgentStart!({ sessionId: "s1", eventType: "turn_start" });
  return {
    ...f,
    workflow,
    totals: () => projectSessionTiming(f.session().sessionTiming, f.clock.now()),
    measurement: (sequence: number) =>
      f.handlers.handleProgress!({
        sessionId: "s1",
        eventType: "response_measurement",
        measurement: measurementFixture({ sequence }),
      }),
  };
}

function streamChunk(
  f: Awaited<ReturnType<typeof timingFixture>>,
  kind: "text" | "thinking" | "tool-arguments",
) {
  if (kind === "text") f.handlers.handleText!({ sessionId: "s1", delta: "text" });
  else if (kind === "thinking") f.handlers.handleThinking!({ sessionId: "s1", delta: "thinking" });
  else
    f.handlers.handleToolCallUpdate!({ sessionId: "s1", id: "args", name: "read", input: "args" });
}

describe("stream timing at the workflow boundary", () => {
  it.each([
    ["text", "foreground"],
    ["thinking", "foreground"],
    ["tool-arguments", "foreground"],
    ["text", "background"],
    ["thinking", "background"],
    ["tool-arguments", "background"],
  ] as const)(
    "retains three covered stream seconds across %s batches in the %s",
    async (kind, mode) => {
      const f = await timingFixture(mode);
      const flushDelay = f.clock.flushDelay;
      const receiptOffset = 1000 - flushDelay;
      await f.clock.advance(receiptOffset);
      f.measurement(1);
      streamChunk(f, kind);
      await f.clock.advance(flushDelay);
      expect(f.session().responseMeasurement).toEqual({
        measurement: measurementFixture(),
        receivedAt: receiptOffset,
      });
      await f.clock.advance(receiptOffset);
      streamChunk(f, kind);
      f.measurement(2);
      f.measurement(3);
      await f.clock.advance(flushDelay);
      expect(f.session().responseMeasurement?.measurement.sequence).toBe(3);
      expect(f.session().responseMeasurement?.receivedAt).toBe(1000 + receiptOffset);
      await f.clock.advance(receiptOffset);
      streamChunk(f, kind);
      await f.clock.advance(flushDelay);
      await f.clock.advance(1000);
      f.handlers.handleMessageEnd!({ sessionId: "s1", data: { role: "assistant", content: [] } });
      expect(f.session().sessionTiming).toMatchObject({
        phase: "wait",
        boundaryAt: 4000,
        totals: { idle: 0, wait: receiptOffset, stream: 3000 + flushDelay, tool: 0 },
      });

      f.handlers.handleAgentStart!({ sessionId: "s1", eventType: "turn_start" });
      await f.clock.advance(receiptOffset);
      f.measurement(4);
      streamChunk(f, kind);
      await f.clock.advance(flushDelay);
      await f.clock.advance(2000);
      expect(f.totals()?.stream).toBe(5000 + 2 * flushDelay);
      f.handlers.handleToolUse!({ sessionId: "s1", id: "one", name: "read", input: {} });
      await f.clock.advance(500);
      f.handlers.handleToolUse!({ sessionId: "s1", id: "two", name: "read", input: {} });
      f.handlers.handleToolUse!({ sessionId: "s1", id: "one", name: "read", input: {} });
      await f.clock.advance(500);
      f.handlers.handleToolResult!({
        sessionId: "s1",
        toolUseId: "one",
        content: "ok",
        isError: false,
      });
      expect(f.session().sessionTiming?.phase).toBe("tool");
      await f.clock.advance(500);
      f.handlers.handleToolResult!({
        sessionId: "s1",
        toolUseId: "two",
        content: "ok",
        isError: false,
      });
      f.handlers.handleToolUse!({ sessionId: "s1", id: "one", name: "read", input: {} });
      expect(f.session().sessionTiming?.phase).toBe("wait");
      await f.clock.advance(500 - flushDelay);
      streamChunk(f, kind);
      f.measurement(5);
      await f.clock.advance(flushDelay);
      await f.clock.advance(1000);
      f.handlers.handleDone!({ sessionId: "s1" });
      const stream = 6000 + 3 * flushDelay;
      expect(f.totals()).toEqual({
        idle: 0,
        wait: 2500 - 3 * flushDelay,
        stream,
        tool: 1500,
        split: {
          thinking: kind === "thinking" ? stream : 0,
          text: kind === "text" ? stream : 0,
          arguments: kind === "tool-arguments" ? stream : 0,
        },
      });
      expect(f.session().isRunning).toBe(false);
      f.workflow.dispose();
    },
  );
  it.each(["message-end", "tool-start", "tool-result", "done", "dispose"])(
    "drains accepted timing once before immediate %s and rejects late callbacks",
    async (boundary) => {
      const f = await timingFixture("background");
      await f.clock.advance(984);
      streamChunk(f, "text");
      await f.clock.advance(16);
      await f.clock.advance(984);
      f.measurement(1);
      streamChunk(f, "thinking");
      streamChunk(f, "tool-arguments");
      const callbacks = [...f.clock.jobs.values()].map((job) => job.callback);
      await f.clock.advance(6);
      if (boundary === "message-end") f.handlers.handleMessageEnd!({ sessionId: "s1" });
      if (boundary === "tool-start")
        f.handlers.handleToolUse!({ sessionId: "s1", id: "t", name: "read", input: {} });
      if (boundary === "tool-result")
        f.handlers.handleToolResult!({
          sessionId: "s1",
          toolUseId: "t",
          content: "ok",
          isError: false,
        });
      if (boundary === "done") f.handlers.handleDone!({ sessionId: "s1" });
      if (boundary === "dispose") f.workflow.dispose();
      expect(f.session().responseMeasurement?.measurement.sequence).toBe(1);
      expect(f.session().responseMeasurement?.receivedAt).toBe(1984);
      expect(f.totals()?.stream).toBe(1006);
      expect(f.totals()?.split).toEqual({ thinking: 0, text: 1000, arguments: 6 });
      expect(f.session().sessionTiming?.phase).toBe(
        boundary === "tool-start"
          ? "tool"
          : boundary === "done"
            ? "idle"
            : boundary === "message-end"
              ? "wait"
              : "stream",
      );
      f.workflow.dispose();
      const saved = f.session();
      callbacks.forEach((callback) => callback());
      f.retained.handleText!({ sessionId: "s1", delta: "late" });
      f.retained.handleProgress!({
        sessionId: "s1",
        eventType: "response_measurement",
        measurement: measurementFixture({ sequence: 2 }),
      });
      expect(f.session()).toBe(saved);
    },
  );

  it("distinguishes delayed receipts from real application-clock reversal and invalid clocks", async () => {
    const f = await timingFixture();
    await f.clock.advance(984);
    streamChunk(f, "text");
    f.measurement(1);
    await f.clock.advance(16);
    expect(f.session().sessionTiming?.phase).toBe("stream");
    f.clock.time = 500;
    f.measurement(2);
    await f.clock.advance(16);
    expect(f.session().responseMeasurement?.measurement.sequence).toBe(2);
    expect(f.session().sessionTiming).toMatchObject({ phase: null, boundaryAt: 516 });
    expect(f.totals()).toEqual({ idle: 0, wait: 984, stream: 0, tool: 0 });
    const timing = f.session().sessionTiming;
    let sequence = 2;
    for (const invalid of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER + 1]) {
      f.clock.time = 600;
      f.measurement(++sequence);
      f.clock.time = invalid;
      f.handlers.handleThinkingEnd!({ sessionId: "s1" });
      expect(f.session().sessionTiming).toEqual(timing);
      expect(f.session().responseMeasurement?.measurement.sequence).toBe(sequence);
    }
    expect(f.session().responseMeasurement?.receivedAt).toBe(600);
    f.workflow.dispose();
  });

  it("preserves acceptance, identity and non-liveness controls at the real timing seam", async () => {
    const f = await timingFixture();
    await f.clock.advance(984);
    f.measurement(10);
    streamChunk(f, "text");
    await f.clock.advance(16);
    const saved = f.session();
    for (const measurement of [
      measurementFixture({ sequence: 9 }),
      measurementFixture({ sequence: 11, elapsedMs: 1 }),
    ]) {
      f.handlers.handleProgress!({
        sessionId: "s1",
        eventType: "response_measurement",
        measurement,
      });
      await f.clock.advance(16);
      expect(f.session()).toBe(saved);
    }
    f.handlers.handleProgress!({
      sessionId: "foreign",
      eventType: "response_measurement",
      measurement: measurementFixture({ sequence: 99 }),
    });
    expect(f.session()).toBe(saved);
    f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
    f.measurement(20);
    await f.clock.advance(16);
    expect(f.session().responseMeasurement).toBeUndefined();
    expect(f.session().isRunning).toBe(false);
    f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
    f.measurement(1);
    await f.clock.advance(16);
    expect(f.session().responseMeasurement?.measurement.sequence).toBe(1);
    expect(f.session().isRunning).toBe(false);
    expect(f.session().sessionTiming?.phase).toBe("idle");
    f.workflow.dispose();
  });
});
