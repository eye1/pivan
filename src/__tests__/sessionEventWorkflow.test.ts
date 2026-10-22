import { describe, expect, it, vi } from "vitest";
import { createObservationRegistry } from "../shared/schedulerObservations";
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
  let probeSequence = 0;
  const effects: SessionEffects = {
    refreshSnapshot: vi.fn(),
    refreshStats: vi.fn(),
    refreshCommands: vi.fn(),
    refreshSettings: vi.fn(),
    probeState: vi.fn(() => ({ requestId: `probe-${++probeSequence}`, sent: Promise.resolve() })),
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
  const observations = createObservationRegistry();
  const context: SessionEventContext = {
    observations: {
      receipts: observations.observe("session-receipts", "/A", "s1", "1s", clock.now),
      liveness: observations.observe("session-liveness", "/A", "s1", "15s", clock.now),
    },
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
  return {
    observations,
    clock,
    published,
    present,
    effects,
    context,
    ...transport,
    start,
    ready,
    errors,
  };
}

const inactiveState = { isStreaming: false, isCompacting: false, pendingMessageCount: 0 };
function reply(f: ReturnType<typeof fixture>, responseId: unknown, data: unknown = inactiveState) {
  f.handlers.handleResponse!({
    sessionId: "s1",
    command: "get_state",
    success: true,
    responseId,
    data,
  });
}

describe("session event application workflow", () => {
  it("waits for every listener and attachment before receipt effects, with retained baseline exclusions", async () => {
    const f = fixture({ reconcileReceipts: vi.fn(async () => true) }, 24);
    const seed = {
      running: true,
      compacting: false,
      questionPending: true,
      executingTools: [],
      receiptFence: { publications: ["old-publication"], ready: ["old-handoff"] },
      release: vi.fn(),
    };
    const hydration = deferred<typeof seed>();
    const recover = vi.fn(() => hydration.promise);
    const workflow = createSessionEventWorkflow(
      f.context,
      f.source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
      recover,
    );
    for (let index = 0; index < eventKeys.length + 2; index += 1) await settle();
    expect(Object.keys(f.handlers)).toHaveLength(eventKeys.length);
    expect(recover).toHaveBeenCalledOnce();
    await f.clock.advance(1_000);
    expect(f.effects.reconcileReceipts).not.toHaveBeenCalled();
    hydration.resolve(seed);
    await workflow.ready;
    expect(seed.release).toHaveBeenCalledOnce();
    expect(f.effects.startGitSync).not.toHaveBeenCalled();
    expect(f.effects.flushGitSync).not.toHaveBeenCalled();
    await f.clock.advance(1_000);
    expect(f.effects.reconcileReceipts).toHaveBeenCalledWith(24, "s1", ["old-publication"]);
    expect(f.effects.reconcileReady).toHaveBeenCalledWith("s1", ["old-handoff"]);
    workflow.dispose();
  });

  it("keeps receipt effects closed on failed recovery inspection even after a panel remount", async () => {
    const f = fixture({ reconcileReceipts: vi.fn(async () => true) }, 24);
    const workflow = createSessionEventWorkflow(
      f.context,
      f.source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
      undefined,
      { publications: [], ready: [], unavailable: true },
    );
    await workflow.ready;
    await f.clock.advance(2_000);
    expect(f.effects.reconcileReceipts).not.toHaveBeenCalled();
    expect(f.effects.reconcileReady).not.toHaveBeenCalled();
    workflow.dispose();
  });

  it("does not attach or run receipt effects after partial listener setup fails", async () => {
    const f = fixture({ reconcileReceipts: vi.fn(async () => true) }, 24);
    const recover = vi.fn();
    const source = {
      ...f.source,
      handleQuestion: async () => {
        throw new Error("listener unavailable");
      },
    };
    const workflow = createSessionEventWorkflow(
      f.context,
      source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
      recover,
    );
    await workflow.ready;
    expect(recover).not.toHaveBeenCalled();
    expect(f.errors).toHaveBeenCalledOnce();
    expect(Object.keys(f.handlers)).toHaveLength(0);
    await f.clock.advance(2_000);
    expect(f.effects.reconcileReceipts).not.toHaveBeenCalled();
    workflow.dispose();
  });

  it("publishes matching saved usage, replaces malformed totals and rejects stale/disposed identities", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    const usage = { input: 100, cacheRead: 300, cacheWrite: 100 };
    const response = (command: string, data: unknown, sessionId = "s1", success = true) =>
      f.handlers.handleResponse!({ sessionId, command, success, data });
    const values = () => f.present.filter((p) => p.kind === "sessionUsage");
    const lastUsage = () => {
      const entries = values();
      return entries[entries.length - 1];
    };
    response("get_session_stats", { sessionId: "old", tokens: usage });
    expect(values()).toHaveLength(0); // No current identity yet.
    response("get_state", { sessionId: "saved", sessionFile: "/saved" });
    response("get_session_stats", { sessionId: "saved", sessionFile: "/saved", tokens: usage });
    expect(lastUsage()).toEqual({ kind: "sessionUsage", sessionPath: "/saved", value: usage });
    response("get_session_stats", { sessionId: "saved", sessionFile: "/saved", tokens: usage });
    expect(lastUsage()?.value).toEqual(usage);
    const count = values().length;
    response("get_session_stats", { sessionId: "foreign", sessionFile: "/foreign", tokens: usage });
    response(
      "get_session_stats",
      { sessionId: "saved", sessionFile: "/saved", tokens: usage },
      "other-rpc",
    );
    expect(values()).toHaveLength(count);
    response("get_session_stats", {
      sessionId: "saved",
      sessionFile: "/saved",
      tokens: { input: 1 },
    });
    expect(lastUsage()?.value).toBeNull();
    response("get_session_stats", {});
    expect(lastUsage()?.value).toBeNull();
    response("get_session_stats", {}, "s1", false);
    expect(lastUsage()?.value).toBeNull();
    expect(f.published.some((p) => p.kind === "sessionError")).toBe(false);

    for (const command of ["new_session", "switch_session", "resume_session", "fork", "clone"]) {
      response(command, {});
      expect(lastUsage()?.value).toBeNull();
      const awaiting = values().length;
      response("get_session_stats", { sessionId: "saved", sessionFile: "/saved", tokens: usage });
      expect(values()).toHaveLength(awaiting);
      response("get_state", { sessionId: command, sessionFile: `/${command}` });
      response("get_session_stats", { sessionId: "saved", sessionFile: "/saved", tokens: usage });
      expect(lastUsage()?.value).toBeNull();
      response("get_session_stats", {
        sessionId: command,
        sessionFile: `/${command}`,
        tokens: usage,
      });
      expect(lastUsage()?.value).toEqual(usage);
    }
    // Ephemeral sessions still have Pi IDs; path absence is not an identity wildcard.
    response("get_state", { sessionId: "ephemeral" });
    response("get_session_stats", { sessionId: "ephemeral", tokens: usage });
    expect(lastUsage()?.value).toEqual(usage);
    response("get_state", { sessionId: "next-ephemeral" });
    response("get_session_stats", { sessionId: "ephemeral", tokens: usage });
    expect(lastUsage()?.value).toBeNull();
    f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
    const disconnected = values().length;
    response("get_state", { sessionId: "next-ephemeral" });
    response("get_session_stats", { sessionId: "next-ephemeral", tokens: usage });
    expect(values()).toHaveLength(disconnected);
    const retained = f.retained.handleResponse!;
    workflow.dispose();
    retained({
      sessionId: "s1",
      command: "get_session_stats",
      success: true,
      data: { tokens: usage },
    });
    expect(values()).toHaveLength(disconnected);
  });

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

  it("distinguishes explicit timing waits from unknown pauses without changing run settlement", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1", eventType: "turn_start" });
    for (const eventType of [
      "auto_retry_start",
      "auto_retry_end",
      "summarization_retry_scheduled",
    ]) {
      f.handlers.handleProgress!({ sessionId: "s1", eventType });
    }
    f.handlers.handleAgentEnd!({ sessionId: "s1", willRetry: true });
    expect(
      f.published.filter(
        (entry) =>
          entry.kind === "responsePhaseChanged" &&
          (entry.payload as { timingWait?: boolean }).timingWait,
      ),
    ).toHaveLength(4);
    f.handlers.handleProgress!({ sessionId: "s1", eventType: "unknown_event" });
    expect(f.published).toContainEqual({
      kind: "responsePhaseChanged",
      payload: { sessionId: "s1", phase: "paused" },
    });
    expect(f.published.some((entry) => entry.kind === "turnIdle")).toBe(false);
    workflow.dispose();
  });

  it("retries an unanswered quiet-state check instead of holding its latch forever", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(60_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(2);
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    workflow.dispose();
  });

  it("recovers from a dropped reply via a correlated retry exactly once", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(60_000);
    reply(f, "probe-1"); // expired first attempt
    reply(f, undefined); // ordinary refresh
    reply(f, "unrelated");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    reply(f, "probe-2");
    reply(f, "probe-2");
    f.handlers.handleDone!({ sessionId: "s1" });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    await f.clock.advance(150);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(2); // existing bounded Git retry
    await f.clock.advance(120_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(2);
    workflow.dispose();
    expect(f.clock.jobs.size).toBe(0);
  });

  it("exhausts unanswered checks once, ignores metadata chatter, and re-arms on real activity", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    for (let i = 0; i < 20; i++) {
      await f.clock.advance(10_000);
      reply(f, undefined);
      f.handlers.handleResponse!({ sessionId: "s1", command: "get_session_stats", data: {} });
      f.handlers.handleStatus!({ sessionId: "s1", status: "idle" });
      f.handlers.handleProgress!({ sessionId: "s1", eventType: "response_measurement" });
    }
    expect(f.effects.probeState).toHaveBeenCalledTimes(3);
    expect(f.published.filter((e) => e.kind === "sessionDiagnostic")).toEqual([
      {
        kind: "sessionDiagnostic",
        payload: { sessionId: "s1", message: expect.stringContaining("use Stop or Escape") },
      },
    ]);
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    reply(f, "probe-3");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    f.handlers.handleText!({ sessionId: "s1", delta: "continuing" });
    await f.clock.advance(30_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(4);
    reply(f, "probe-4");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    workflow.dispose();
  });

  it.each(["reject", "throw", "failed-response"])(
    "bounds %s failures without settling",
    async (failure) => {
      const probeState = vi.fn(() => {
        if (failure === "throw") throw new Error("send unavailable");
        return {
          requestId: "failed-probe",
          sent:
            failure === "reject"
              ? Promise.reject(new Error("send unavailable"))
              : Promise.resolve(),
        };
      });
      const f = fixture({ probeState });
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      for (let i = 0; i < 3; i++) {
        await f.clock.advance(i === 0 ? 30_000 : 15_000);
        if (failure === "failed-response")
          f.handlers.handleResponse!({
            sessionId: "s1",
            command: "get_state",
            responseId: "failed-probe",
            success: false,
            data: null,
            error: "unavailable",
          });
      }
      await f.clock.advance(120_000);
      expect(probeState).toHaveBeenCalledTimes(3);
      expect(
        f.published.filter(
          (e) =>
            e.kind === "sessionDiagnostic" && JSON.stringify(e.payload).includes("after 3 checks"),
        ),
      ).toHaveLength(1);
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      workflow.dispose();
    },
  );

  it.each([
    null,
    {},
    [],
    { isStreaming: false },
    { ...inactiveState, pendingMessageCount: -1 },
    { ...inactiveState, pendingMessageCount: 0.5 },
    { ...inactiveState, pendingMessageCount: NaN },
    { ...inactiveState, isCompacting: "false" },
  ])("rejects incomplete or invalid inactivity evidence: %j", async (data) => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    reply(f, "probe-1", data);
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    await f.clock.advance(15_000);
    reply(f, "probe-2");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    workflow.dispose();
  });

  it.each([
    { ...inactiveState, isStreaming: true },
    { ...inactiveState, isCompacting: true },
    { ...inactiveState, pendingMessageCount: 1 },
  ])("keeps long quiet active work running: %j", async (data) => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    for (let i = 1; i <= 5; i++) {
      await f.clock.advance(30_000);
      reply(f, `probe-${i}`, data);
    }
    expect(f.effects.probeState).toHaveBeenCalledTimes(5);
    expect(f.published.some((e) => e.kind === "turnIdle" || e.kind === "sessionDiagnostic")).toBe(
      false,
    );
    workflow.dispose();
  });

  it.each(["question", "tool", "compaction"])(
    "does not settle an outstanding %s from a contradictory idle snapshot",
    async (boundary) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      if (boundary === "question")
        f.handlers.handleQuestion!({
          sessionId: "s1",
          id: "q",
          method: "confirm",
          title: "Continue?",
        });
      if (boundary === "tool")
        f.handlers.handleToolUse!({ sessionId: "s1", id: "tool", name: "bash", input: {} });
      if (boundary === "compaction")
        f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      await f.clock.advance(30_000);
      reply(f, "probe-1");
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      if (boundary === "question")
        f.handlers.handleProgress!({ sessionId: "s1", eventType: "ui_prompt_end" });
      if (boundary === "tool")
        f.handlers.handleToolResult!({
          sessionId: "s1",
          toolUseId: "tool",
          content: "done",
          isError: false,
        });
      if (boundary === "compaction")
        f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual" });
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      await f.clock.advance(30_000);
      reply(f, "probe-2");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      workflow.dispose();
    },
  );

  it.each(["question", "ui-prompt"])(
    "keeps a pending %s exclusion across unrelated output",
    async (boundary) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      if (boundary === "question")
        f.handlers.handleQuestion!({
          sessionId: "s1",
          id: "q",
          method: "confirm",
          title: "Continue?",
        });
      else f.handlers.handleProgress!({ sessionId: "s1", eventType: "ui_prompt_start" });
      f.handlers.handleText!({
        sessionId: "s1",
        delta: "Other output does not answer the question",
      });
      await f.clock.advance(30_000);
      reply(f, "probe-1");
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      f.handlers.handleProgress!({ sessionId: "s1", eventType: "ui_prompt_end" });
      await f.clock.advance(30_000);
      reply(f, "probe-2");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      workflow.dispose();
    },
  );

  it.each(["done", "disconnect", "abort", "error"])(
    "cleans probes after %s and rejects replies in a new manual run",
    async (boundary) => {
      const pending = deferred<void>();
      const f = fixture({
        probeState: vi
          .fn()
          .mockReturnValueOnce({ requestId: "old", sent: pending.promise })
          .mockReturnValue({ requestId: "new", sent: Promise.resolve() }),
      });
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      await f.clock.advance(30_000);
      if (boundary === "done") f.handlers.handleDone!({ sessionId: "s1" });
      if (boundary === "disconnect")
        f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
      if (boundary === "abort")
        f.handlers.handleResponse!({ sessionId: "s1", command: "abort", success: true, data: {} });
      if (boundary === "error")
        f.handlers.handleError!({ sessionId: "s1", message: "terminal failure" });
      await f.clock.advance(150);
      const idleCount = f.published.filter((e) => e.kind === "turnIdle").length;
      f.handlers.handleAgentStart!({ sessionId: "s1" });
      await f.clock.advance(30_000);
      pending.reject(new Error("late send failure"));
      await settle();
      reply(f, "old");
      f.handlers.handleResponse!({
        sessionId: "foreign",
        command: "get_state",
        responseId: "new",
        success: true,
        data: inactiveState,
      });
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(idleCount);
      reply(f, "new");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(idleCount + 1);
      workflow.dispose();
    },
  );

  it("rejects late send failure/reply after disposal and uses new correlation after reconnect", async () => {
    const pending = deferred<void>();
    const f = fixture({
      probeState: vi
        .fn()
        .mockReturnValueOnce({ requestId: "old", sent: pending.promise })
        .mockReturnValue({ requestId: "new", sent: Promise.resolve() }),
    });
    const first = f.start();
    await first.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    first.dispose();
    const before = [...f.published];
    pending.reject(new Error("late send failure"));
    await settle();
    f.retained.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      responseId: "old",
      success: true,
      data: inactiveState,
    });
    expect(f.published).toEqual(before);
    expect(f.clock.jobs.size).toBe(0);
    const second = f.start();
    await second.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    reply(f, "old");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    reply(f, "new");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    second.dispose();
  });

  it("keeps newer progress authoritative over a delayed quiet-state response", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleText!({ sessionId: "s1", delta: "start" });
    await f.clock.advance(30_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(1);
    f.handlers.handleText!({ sessionId: "s1", delta: "new" });
    reply(f, "probe-1");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    await f.clock.advance(30_000);
    reply(f, "probe-2");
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
      responseId: "probe-1",
      success: true,
      data: { isStreaming: false, isCompacting: true, pendingMessageCount: 0 },
    });
    await f.clock.advance(30_000);
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      success: false,
      responseId: "probe-2",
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
    reply(f, "probe-1");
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

  it("cannot let failed instrumentation change receipt results, timers or event delivery", async () => {
    const f = fixture({ reconcileReceipts: vi.fn(async () => true) }, 7);
    const fail = () => {
      throw new Error("observation failure");
    };
    f.context.observations = {
      receipts: { start: fail, finish: fail, active: fail, dispose: fail },
      liveness: { start: fail, finish: fail, active: fail, dispose: fail },
    };
    const workflow = f.start();
    await workflow.ready;
    await f.clock.advance(1000);
    expect(f.effects.reconcileReady).toHaveBeenCalledTimes(2);
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(1);
    workflow.dispose();
    expect(f.clock.jobs.size).toBe(0);
    expect(f.errors).not.toHaveBeenCalled();
  });

  it("observes real receipt completion/backpressure/disposal without changing cadence or following late work", async () => {
    const pending = deferred<boolean>();
    const f = fixture({ reconcileReceipts: () => pending.promise }, 7);
    const workflow = f.start();
    await workflow.ready;
    await f.clock.advance(2000);
    const receipt = () =>
      f.observations.snapshot().find((cell) => cell.jobId === "session-receipts")!;
    expect(receipt().current).not.toBeNull();
    expect(receipt().latest).toBeNull();
    workflow.dispose();
    expect(receipt().latest?.outcome).toBe("cancelled");
    pending.resolve(true);
    await settle();
    expect(receipt().latest?.outcome).toBe("cancelled");
    expect(f.effects.reconcileReady).not.toHaveBeenCalled();
    expect(f.clock.jobs.size).toBe(0);
  });

  it("records quiet probe result only on a correlated valid response, not send acceptance", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    const liveness = () =>
      f.observations.snapshot().find((cell) => cell.jobId === "session-liveness")!;
    expect(liveness().current).not.toBeNull();
    expect(liveness().latest).toBeNull();
    reply(f, "unrelated");
    expect(liveness().latest).toBeNull();
    reply(f, "probe-1", { ...inactiveState, isStreaming: true });
    expect(liveness().latest?.outcome).toBe("success");
    expect(f.published.some((event) => event.kind === "turnIdle")).toBe(false);
    workflow.dispose();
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
