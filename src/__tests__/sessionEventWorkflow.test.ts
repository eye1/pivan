import { describe, expect, it, vi } from "vitest";
import {
  createSessionEventMemory,
  createSessionEventWorkflow,
  type SessionClock,
  type SessionEventContext,
  type SessionEventSource,
  type SessionEffects,
  type SessionFacts,
  type SessionPresentation,
} from "../features/session-events/application/index";

type SessionEventRouter = { [K in keyof SessionEventSource]: Parameters<SessionEventSource[K]>[0] };

// No React, Redux, native services, browser timers or mocked internal modules.
// These doubles implement only the published output/transport/clock capabilities.
class Clock implements SessionClock {
  time = 100;
  nextId = 0;
  jobs = new Map<number, { at: number; callback: () => void; repeat?: number }>();
  now = () => this.time;
  timeout = (callback: () => void, delay: number) => this.add(callback, delay);
  interval = (callback: () => void, delay: number) => this.add(callback, delay, delay);
  clearTimeout = (id: unknown) => {
    this.jobs.delete(id as number);
  };
  clearInterval = this.clearTimeout;
  cancelFrame = this.clearTimeout;
  add(callback: () => void, delay: number, repeat?: number) {
    const id = ++this.nextId;
    this.jobs.set(id, { at: this.time + delay, callback, repeat });
    return id;
  }
  async advance(ms: number) {
    const end = this.time + ms;
    for (;;) {
      const next = [...this.jobs]
        .filter(([, job]) => job.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      const [id, job] = next;
      this.time = job.at;
      if (job.repeat) job.at += job.repeat;
      else this.jobs.delete(id);
      job.callback();
      await settle();
    }
    this.time = end;
  }
}
async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const eventKeys = [
  "handleStatus",
  "handleText",
  "handleThinking",
  "handleThinkingEnd",
  "handleMessageEnd",
  "handleToolUse",
  "handleToolCallUpdate",
  "handleToolResult",
  "handleFileEditing",
  "handleFileEdited",
  "handleQuestion",
  "handleDone",
  "handleAgentStart",
  "handleAgentEnd",
  "handleToolOutputUpdate",
  "handleQueueUpdate",
  "handleProgress",
  "handleCompactionStart",
  "handleCompactionEnd",
  "handleResponse",
  "handleError",
  "handleWorkspaceCommands",
] as const;
function eventSource() {
  const handlers: Partial<SessionEventRouter> = {};
  const retained: Partial<SessionEventRouter> = {};
  const order: string[] = [];
  const source = Object.fromEntries(
    eventKeys.map((key) => [
      key,
      async (handler: SessionEventRouter[typeof key], sid: string) => {
        order.push(`${key}:${sid}`);
        Object.assign(handlers, { [key]: handler });
        Object.assign(retained, { [key]: handler });
        return () => {
          delete handlers[key];
        };
      },
    ]),
  ) as SessionEventSource;
  return { source, handlers, retained, order };
}
function fixture(overrides: Partial<SessionEffects> = {}, cockpitSessionId: number | null = null) {
  const clock = new Clock();
  const published: Array<{ kind: string; payload: unknown }> = [];
  const present: SessionPresentation[] = [];
  const record = (kind: string) => (payload: unknown) => {
    published.push({ kind, payload });
  };
  const facts: SessionFacts = {
    compactionEnded: record("compactionEnded"),
    compactionStarted: record("compactionStarted"),
    messageFinalized: record("messageFinalized"),
    questionReceived: record("questionReceived"),
    sessionConnected: record("sessionConnected"),
    sessionDisconnected: record("sessionDisconnected"),
    sessionError: record("sessionError"),
    sessionDiagnostic: record("sessionDiagnostic"),
    textReceived: record("textReceived"),
    thinkingEnded: record("thinkingEnded"),
    thinkingReceived: record("thinkingReceived"),
    statusReceived: record("statusReceived"),
    toolCallUpdate: record("toolCallUpdate"),
    toolOutputUpdated: record("toolOutputUpdated"),
    toolUseEnded: record("toolUseEnded"),
    toolUseStarted: record("toolUseStarted"),
    turnIdle: record("turnIdle"),
    turnRunning: record("turnRunning"),
    responsePhaseChanged: record("responsePhaseChanged"),
    responseMeasurementReceived: record("responseMeasurementReceived"),
    agentBusy: record("agentBusy"),
    agentIdle: record("agentIdle"),
    fileEditing: record("fileEditing"),
    harnessSessionEnded: record("harnessSessionEnded"),
    cockpitSessionRemoved: record("cockpitSessionRemoved"),
    diffRecordsClearedForSession: record("diffRecordsClearedForSession"),
    clearActivity: record("clearActivity"),
    sessionPathUpdated: record("sessionPathUpdated"),
  };
  const effects: SessionEffects = {
    refreshSnapshot: vi.fn(),
    refreshStats: vi.fn(),
    refreshCommands: vi.fn(),
    refreshSettings: vi.fn(),
    refreshState: vi.fn(),
    canonicalPath: (path) => path,
    diffRecordId: (sid, tool, path) => `${sid}:${tool}:${path}`,
    processPiRpcFileEdited: vi.fn(),
    processGuidedTaskCreationEvidence: vi.fn(),
    persistKanbanSchedulerSessionCost: vi.fn(),
    persistGuidedCreatePlanningSessionCost: vi.fn(),
    reconcileReceipts: vi.fn(async () => false),
    reconcileReady: vi.fn(async () => {}),
    receiptUnavailable: vi.fn(),
    gitEnabled: () => true,
    startGitSync: vi.fn(async () => "clean"),
    flushGitSync: vi.fn(),
    gitSucceeded: vi.fn(),
    gitFailed: vi.fn(),
    ...overrides,
  };
  const context: SessionEventContext = {
    sessionId: "s1",
    cockpitSessionId,
    takePromptPreview: () => "prompt",
    facts,
    effects,
    clock,
    present: (value) => present.push(value),
  };
  const transport = eventSource();
  const ready = vi.fn(() => transport.order.push("ready"));
  const errors = vi.fn();
  const memory = createSessionEventMemory();
  const start = () => createSessionEventWorkflow(context, transport.source, memory, ready, errors);
  return { clock, published, present, effects, context, ...transport, start, ready, errors };
}

describe("session event application workflow", () => {
  it("routes measurement facts without phase/settlement effects and rejects foreign/disposed facts", async () => {
    const { measurementFixture } = await import("./factories/piResponseMeasurement");
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    const payload = {
      sessionId: "s1",
      eventType: "response_measurement",
      measurement: measurementFixture(),
    };
    f.handlers.handleProgress!(payload);
    f.handlers.handleProgress!({
      ...payload,
      measurement: measurementFixture({ sequence: 2, lastMs: 4499 }),
    });
    const receivedAt = f.context.clock.now();
    expect(f.published).toHaveLength(0);
    await f.clock.advance(16);
    expect(f.published.map((e) => e.kind)).toEqual(["responseMeasurementReceived"]);
    expect(f.published[0].payload).toMatchObject({
      receivedAt,
      measurement: { sequence: 2, lastMs: 4499 },
    });
    f.handlers.handleProgress!({ ...payload, sessionId: "foreign" });
    workflow.dispose();
    f.retained.handleProgress!(payload);
    expect(f.published).toHaveLength(1);
  });
  it("flushes ordered streams before finalization and settles once; foreign/late input publishes nothing", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    expect(f.order.slice(0, 3)).toEqual(["handleResponse:s1", "ready", "handleStatus:s1"]);
    f.handlers.handleText!({ sessionId: "s1", delta: "a" });
    f.handlers.handleText!({ sessionId: "s1", delta: "b" });
    f.handlers.handleThinking!({ sessionId: "s1", delta: "why" });
    f.handlers.handleMessageEnd!({
      sessionId: "s1",
      data: { role: "assistant", content: [{ type: "text", text: "abc" }] },
    });
    expect(f.published.map((e) => e.kind)).toEqual([
      "turnRunning",
      "textReceived",
      "thinkingReceived",
      "responsePhaseChanged",
      "messageFinalized",
    ]);
    expect(f.published[1].payload).toEqual({ sessionId: "s1", delta: "ab" });
    expect(f.published[4].payload).toMatchObject({
      text: "abc",
      thinking: "",
      appendIfMissing: true,
    });
    f.handlers.handleAgentEnd!({ sessionId: "s1" });
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    f.handlers.handleDone!({ sessionId: "s1" });
    f.handlers.handleDone!({ sessionId: "s1" });
    f.handlers.handleStatus!({ sessionId: "s1", status: "idle" });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    const before = [...f.published];
    f.handlers.handleText!({ sessionId: "foreign", delta: "wrong" });
    workflow.dispose();
    f.retained.handleResponse!({ sessionId: "s1", command: "get_state", data: {} });
    f.retained.handleDone!({ sessionId: "s1" });
    await f.clock.advance(60_000);
    expect(f.published).toEqual(before);
    expect(f.clock.jobs.size).toBe(0);
    expect(Object.keys(f.handlers)).toEqual([]);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
  });

  it("keeps model-output-start liveness facts without publishing synthetic status activity", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleProgress!({
      sessionId: "s1",
      eventType: "model_output_start",
      message: "Model output started",
    });
    f.handlers.handleProgress!({ sessionId: "s1", eventType: "model_output_start" });
    f.handlers.handleProgress!({
      sessionId: "s1",
      eventType: "model_output_start",
      message: "Thinking started",
    });
    expect(f.published).toContainEqual({ kind: "turnRunning", payload: "s1" });
    expect(f.published).toContainEqual({
      kind: "responsePhaseChanged",
      payload: { sessionId: "s1", phase: "output" },
    });
    expect(f.published.filter((entry) => entry.kind === "statusReceived")).toEqual([]);
    workflow.dispose();
  });

  it("keeps newer progress authoritative over a delayed quiet-state response", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleText!({ sessionId: "s1", delta: "start" });
    await f.clock.advance(30_000);
    expect(f.effects.refreshState).toHaveBeenCalledTimes(1);
    f.handlers.handleText!({ sessionId: "s1", delta: "new" });
    f.handlers.handleResponse!({ sessionId: "s1", command: "get_state", success: true, data: {} });
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    await f.clock.advance(30_000);
    f.handlers.handleResponse!({ sessionId: "s1", command: "get_state", success: true, data: {} });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    workflow.dispose();
  });

  it("does not settle on active liveness or failed metadata; keeps diagnostics", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      data: { isCompacting: true },
    });
    await f.clock.advance(30_000);
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      success: false,
      error: "unavailable",
      data: null,
    });
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    expect(f.published).toContainEqual({
      kind: "sessionDiagnostic",
      payload: { sessionId: "s1", message: "get_state: unavailable" },
    });
    workflow.dispose();
  });

  it("retains compaction lifecycle and normal quiet-state settlement without false missed-settlement diagnostic", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
    f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual" });
    expect(f.published.filter((e) => e.kind === "compactionStarted")).toHaveLength(1);
    expect(f.present).toContainEqual({ kind: "isCompacting", value: false });
    await f.clock.advance(30_000);
    f.handlers.handleResponse!({ sessionId: "s1", command: "get_state", data: {} });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(JSON.stringify(f.published)).not.toContain("reconciling missed settlement");
    workflow.dispose();
  });

  it("coalesces tool previews and prevents duplicate file-result ingestion", async () => {
    const f = fixture({}, 7);
    const workflow = f.start();
    await workflow.ready;
    for (const input of ["{", '{"path":"a"}'])
      f.handlers.handleToolCallUpdate!({ sessionId: "s1", id: "tool", name: "write", input });
    await f.clock.advance(16);
    expect(f.published.filter((e) => e.kind === "toolCallUpdate")).toEqual([
      {
        kind: "toolCallUpdate",
        payload: { sessionId: "s1", id: "tool", name: "write", input: '{"path":"a"}' },
      },
    ]);
    const diffPayload = { before: "", after: "a" };
    f.handlers.handleFileEdited!({
      sessionId: "s1",
      cockpitSessionId: 7,
      toolUseId: "tool",
      name: "write",
      filePath: "a",
      diffPayload,
    });
    f.handlers.handleToolResult!({
      sessionId: "s1",
      cockpitSessionId: 7,
      toolUseId: "tool",
      content: "ok",
      isError: false,
      diffPayload,
    });
    expect(f.effects.processPiRpcFileEdited).toHaveBeenCalledTimes(1);
    expect(f.published).toContainEqual({
      kind: "toolUseEnded",
      payload: expect.objectContaining({ diffRecordId: "7:tool:a", diffPayload: undefined }),
    });
    workflow.dispose();
  });

  it("bounds receipt backpressure and stops after 30 failures", async () => {
    const pending = deferred<boolean>();
    const reconcileReceipts = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValue(new Error("offline"));
    const f = fixture({ reconcileReceipts }, 7);
    const workflow = f.start();
    await workflow.ready;
    await f.clock.advance(5_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(1);
    pending.reject(new Error("offline"));
    await settle();
    await f.clock.advance(60_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(30);
    expect(f.effects.receiptUnavailable).toHaveBeenCalledWith(7);
    expect(f.effects.reconcileReady).not.toHaveBeenCalled();
    workflow.dispose();
  });

  it("retains unsupported receipt behavior and readiness after supported receipt reconciliation", async () => {
    const reconcileReceipts = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const f = fixture({ reconcileReceipts }, 7);
    const workflow = f.start();
    await workflow.ready;
    await f.clock.advance(5_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    expect(f.effects.reconcileReady).toHaveBeenCalledTimes(1);
    workflow.dispose();
  });

  it.each(["success", "failure"] as const)(
    "rejects late Git %s and cancels turn retry on disposal",
    async (outcome) => {
      const pending = deferred<string>();
      const f = fixture({ startGitSync: () => pending.promise });
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
      f.handlers.handleDone!({ sessionId: "s1" });
      workflow.dispose();
      if (outcome === "success") pending.resolve("clean");
      else pending.reject(new Error("old"));
      await settle();
      await f.clock.advance(150);
      expect(f.effects.gitSucceeded).not.toHaveBeenCalled();
      expect(f.effects.gitFailed).not.toHaveBeenCalled();
      expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    },
  );

  it("does not start readiness reconciliation after a disposed receipt request completes", async () => {
    const pending = deferred<boolean>();
    const f = fixture({ reconcileReceipts: () => pending.promise }, 7);
    const workflow = f.start();
    await workflow.ready;
    workflow.dispose();
    pending.resolve(true);
    await settle();
    expect(f.effects.reconcileReady).not.toHaveBeenCalled();
    expect(f.clock.jobs.size).toBe(0);
  });

  it("cleans a late listener registration and never announces readiness after disposal", async () => {
    const f = fixture();
    const pending = deferred<() => void>();
    const unlisten = vi.fn();
    f.source.handleResponse = () => pending.promise;
    const workflow = f.start();
    workflow.dispose();
    pending.resolve(unlisten);
    await workflow.ready;
    expect(unlisten).toHaveBeenCalledTimes(1);
    expect(f.ready).not.toHaveBeenCalled();
    expect(f.effects.refreshSnapshot).not.toHaveBeenCalled();
    expect(f.clock.jobs.size).toBe(0);
  });

  it("reports subscription failure and releases earlier subscriptions", async () => {
    const f = fixture();
    f.source.handleText = async () => {
      throw new Error("registration");
    };
    const workflow = f.start();
    await workflow.ready;
    expect(f.errors).toHaveBeenCalledWith(new Error("registration"));
    expect(Object.keys(f.handlers)).toEqual([]);
    expect(f.effects.refreshSnapshot).not.toHaveBeenCalled();
    workflow.dispose();
  });
});
