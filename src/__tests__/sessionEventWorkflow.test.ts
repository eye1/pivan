import { configureStore } from "@reduxjs/toolkit";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionFacts } from "../features/session-events/events/factsAdapter";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { buildActivityFeedRenderPlan } from "../features/session-interaction/domain/piRpcActivityFeedPlan";
import {
  piRpcSlice,
  sessionConnecting,
  promptSubmitted,
  userInputSent,
  sessionStatusSnapshotUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import { createCompactionRequestTracker } from "../shared/pi";
import { projectSessionTiming } from "../shared/piSessionTiming";
import { responseMeasurementLabels } from "../shared/piResponseMeasurement";
import type { AppDispatch } from "../store/store";
import { measurementFixture } from "./factories/piResponseMeasurement";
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
  flushDelay = 16;
  scheduleStreamFlush = (callback: () => void) => {
    const id = this.add(callback, this.flushDelay);
    return () => this.clearTimeout(id);
  };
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
  "handlePublicationAvailable",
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
    inputDispositionReceived: record("inputDispositionReceived"),
    queueUpdated: record("queueUpdated"),
    queueCleared: record("queueCleared"),
    queueClearFailed: record("queueClearFailed"),
    queuedInputRejected: record("queuedInputRejected"),
    turnIdle: record("turnIdle"),
    turnRunning: record("turnRunning"),
    responsePhaseChanged: record("responsePhaseChanged"),
    responseMeasurementReceived: record("responseMeasurementReceived"),
    agentBusy: record("agentBusy"),
    agentIdle: record("agentIdle"),
    harnessSessionEnded: record("harnessSessionEnded"),
    cockpitSessionRemoved: record("cockpitSessionRemoved"),
    clearActivity: record("clearActivity"),
    sessionIdentityChanged: record("sessionIdentityChanged"),
    sessionPathUpdated: record("sessionPathUpdated"),
  };
  let probeSequence = 0;
  const effects: SessionEffects = {
    contextUsageInvalidated: () => false,
    refreshSnapshot: vi.fn(() => 0),
    refreshStats: vi.fn(),
    refreshCommands: vi.fn(),
    refreshSettings: vi.fn(),
    probeState: vi.fn(() => ({ requestId: `probe-${++probeSequence}`, sent: Promise.resolve() })),
    processGuidedTaskCreationEvidence: vi.fn(),
    persistKanbanSchedulerSessionCost: vi.fn(),
    persistGuidedCreatePlanningSessionCost: vi.fn(),
    reconcileReceipts: vi.fn(async () => ({ capable: false, outstanding: false })),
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
  const compactionRequests = createCompactionRequestTracker();
  const context: SessionEventContext = {
    compactionRequests,
    observations: {
      liveness: observations.observe("session-liveness", "/A", "s1", "15s", clock.now),
    },
    sessionId: "s1",
    cockpitSessionId,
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
    compactionRequests,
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

afterEach(() => vi.restoreAllMocks());

describe("native connection recovery notices", () => {
  it("keeps one live status and the first error in Session; moves attempts to Debug", async () => {
    const f = fixture();
    const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
    store.dispatch(sessionConnecting("s1"));
    f.context.facts = createSessionFacts(store.dispatch as AppDispatch);
    const workflow = f.start();
    await workflow.ready;
    const session = () => store.getState().piRpc.sessions.s1;
    const failure = (errorMessage: string, timestamp: number, transientConnection = true) =>
      f.handlers.handleMessageEnd?.({
        sessionId: "s1",
        data: {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage,
          timestamp,
          transientConnection,
        },
      });
    const notice = (reason: string, message = "") =>
      f.handlers.handleProgress?.({
        sessionId: "s1",
        eventType: "connection_recovery",
        reason,
        message,
      });
    const visible = () => {
      const log = session().activityLog;
      const plan = buildActivityFeedRenderPlan(log);
      return log.flatMap((entry, index) =>
        entry.type === "status" && !plan.hiddenStatusIndexes.has(index) ? [entry.status] : [],
      );
    };
    f.handlers.handleStatus?.({ sessionId: "s1", status: "connected" });
    f.handlers.handleAgentStart?.({ sessionId: "s1" });
    failure("getaddrinfo ENOTFOUND", 1);
    f.handlers.handleProgress?.({
      sessionId: "s1",
      eventType: "auto_retry_start",
      transientConnection: true,
      message: "getaddrinfo ENOTFOUND",
      attempt: 1,
      maxAttempts: 3,
      delayMs: 2000,
    });
    failure("stream ended before message_stop", 2);
    f.handlers.handleProgress?.({
      sessionId: "s1",
      eventType: "auto_retry_failed",
      transientConnection: true,
      message: "stream ended before message_stop",
    });
    notice("waiting", "Connection lost · waiting for network");
    f.handlers.handleDone?.({ sessionId: "s1" });
    expect(session().connectionRecovery).toBe("waiting");
    expect(session().isRunning).toBe(false);
    expect(visible()).toEqual(["error: getaddrinfo ENOTFOUND"]);
    expect(
      deriveAiActivityBrowser(session().activityLog).items.map((item) =>
        item.kind === "message" ? item.body : null,
      ),
    ).toEqual(
      expect.arrayContaining([
        "getaddrinfo ENOTFOUND · attempt 1/3 · delay 2000ms",
        "error: stream ended before message_stop",
        "stream ended before message_stop",
      ]),
    );
    await f.clock.advance(130_000);
    expect(f.effects.probeState).not.toHaveBeenCalled();
    notice("resuming", "Resuming…");
    expect(session().connectionRecovery).toBe("resuming");
    expect(session().isRunning).toBe(false);
    f.handlers.handleAgentStart?.({ sessionId: "s1" });
    failure("invalid API key", 3, false);
    f.handlers.handleDone?.({ sessionId: "s1" });
    expect(session().connectionRecovery).toBeUndefined();
    expect(session().status).toBe("error");
    expect(visible()).toEqual(["error: getaddrinfo ENOTFOUND", "error: invalid API key"]);
    notice("fallback", "Could not resume automatically.");
    expect(visible()).toContain("Could not resume automatically.");
    workflow.dispose();
  });

  it("does not reset quiet-run correlation or grant automatic replay authority", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart?.({ sessionId: "s1" });
    await f.clock.advance(21_000);
    f.handlers.handleProgress?.({
      sessionId: "s1",
      eventType: "connection_recovery",
      reason: "resuming",
      message: "Resuming…",
    });
    await f.clock.advance(9_000);
    expect(f.effects.probeState).toHaveBeenCalledOnce();
    expect(f.published.filter((entry) => entry.kind === "sessionDiagnostic")).toEqual([]);
    workflow.dispose();
  });
});

describe("compaction-only context usage validity", () => {
  it.each([
    ["manual", "event-first"],
    ["manual", "response-first"],
    ["auto", "event-first"],
  ])(
    "invalidates accepted %s success (%s), not unavailable ordinary reads",
    async (reason, order) => {
      const f = fixture();
      const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
      store.dispatch(sessionConnecting("s1"));
      f.context.facts = createSessionFacts(store.dispatch as AppDispatch);
      f.context.present = (fact) => {
        if (fact.kind === "contextPct")
          store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "s1", contextPct: fact.value }));
      };
      const workflow = f.start();
      await workflow.ready;
      const respond = (percent: unknown, responseId?: string, success = true) =>
        f.handlers.handleResponse!({
          sessionId: "s1",
          command: "get_session_stats",
          success,
          responseId,
          data: { contextUsage: { percent } },
        });
      const pct = () => store.getState().piRpc.sessions.s1.contextPct;
      respond(72);
      for (const unavailable of [null, undefined, -1, "17", NaN]) {
        respond(unavailable);
        expect(pct()).toBe(72);
      }
      respond(undefined, undefined, false);
      expect(pct()).toBe(72);
      if (reason === "manual") f.compactionRequests.requested("manual-compact");
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason, recoverySequence: 1 });
      expect(pct()).toBe(72);
      const compactResponse = () =>
        f.handlers.handleResponse!({
          sessionId: "s1",
          command: "compact",
          success: true,
          responseId: "manual-compact",
          data: { summary: "compacted" },
        });
      if (order === "response-first") compactResponse();
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason,
        recoverySequence: 2,
        aborted: false,
        willRetry: false,
        result: { summary: "compacted" },
      });
      expect(pct()).toBeNull();
      respond(null, "context-usage-3");
      respond(72);
      expect(pct()).toBeNull();
      respond(17, "context-usage-2");
      expect(pct()).toBe(17);
      if (reason === "manual") compactResponse();
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason,
        recoverySequence: 2,
        aborted: false,
        willRetry: false,
        result: { summary: "duplicate" },
      });
      respond(99, "context-usage-1");
      respond(99, "context-usage-2");
      expect(pct()).toBe(17);
      respond(0, "context-usage-4");
      expect(pct()).toBe(0);
      workflow.dispose();
    },
  );

  it("fences actual pre-boundary requests across reconnection, then resets on real identity/disconnect", async () => {
    const f = fixture({ refreshSnapshot: vi.fn(() => 10) });
    const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
    store.dispatch(sessionConnecting("s1"));
    f.context.facts = createSessionFacts(store.dispatch as AppDispatch);
    f.context.present = (fact) => {
      if (fact.kind === "contextPct")
        store.dispatch(
          sessionStatusSnapshotUpdated({
            sessionId: "s1",
            contextPct: fact.value,
          }),
        );
    };
    let workflow = f.start();
    await workflow.ready;
    const pct = () => store.getState().piRpc.sessions.s1.contextPct;
    const respond = (command: string, data: unknown, sequence?: number, success = true) =>
      f.handlers.handleResponse!({
        sessionId: "s1",
        command,
        data,
        success,
        responseId: sequence === undefined ? undefined : `context-usage-${sequence}`,
      });
    const identity = { sessionId: "logical-A", sessionFile: "/A" };
    respond("get_state", identity);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 72 } });
    for (const outcome of [{ aborted: true }, { errorMessage: "failure" }, {}]) {
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual", ...outcome });
      expect(pct()).toBe(72);
    }
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
    f.handlers.handleCompactionEnd!({
      sessionId: "s1",
      reason: "manual",
      result: { summary: "ok" },
    });
    expect(pct()).toBeNull();
    workflow.dispose();
    workflow = f.start();
    await workflow.ready;
    respond("get_state", { ...identity, tokensUsed: 72, contextWindow: 100 }, 9);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 72 } }, 10);
    respond("get_session_stats", {}, 11, false);
    expect(pct()).toBeNull();
    respond("get_state", identity, 12);
    respond(
      "get_session_stats",
      { sessionId: "foreign", sessionFile: "/B", contextUsage: { percent: 99 } },
      13,
    );
    expect(pct()).toBeNull();
    workflow.dispose();
    f.effects.contextUsageInvalidated = () => pct() === null;
    workflow = createSessionEventWorkflow(
      f.context,
      f.source,
      createSessionEventMemory(),
      f.ready,
      f.errors,
    );
    await workflow.ready;
    respond("get_session_stats", { ...identity, contextUsage: { percent: 72 } }, 9);
    expect(pct()).toBeNull();
    respond("get_state", identity, 12);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 17 } }, 14);
    expect(pct()).toBe(17);
    respond("new_session", { cancelled: false });
    expect(pct()).toBe(0);
    respond("get_state", { sessionId: "logical-B", sessionFile: "/B" }, 15);
    respond("get_session_stats", { ...identity, contextUsage: { percent: 99 } }, 16);
    expect(pct()).toBe(0);
    respond(
      "get_session_stats",
      { sessionId: "logical-B", sessionFile: "/B", contextUsage: { percent: 0 } },
      17,
    );
    expect(pct()).toBe(0);
    f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
    respond("get_session_stats", { contextUsage: { percent: 99 } }, 18);
    expect(pct()).toBe(0);
    workflow.dispose();
  });
});

async function timingFixture(mode: "foreground" | "background" = "foreground") {
  const f = fixture();
  f.clock.time = 0;
  f.clock.flushDelay = mode === "foreground" ? 16 : 250;
  vi.spyOn(Date, "now").mockImplementation(f.clock.now);
  const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
  store.dispatch(sessionConnecting("s1"));
  f.context.facts = createSessionFacts(store.dispatch as AppDispatch);
  const workflow = f.start();
  await workflow.ready;
  f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
  f.handlers.handleAgentStart!({ sessionId: "s1", eventType: "turn_start" });
  return {
    ...f,
    store,
    workflow,
    session: () => store.getState().piRpc.sessions.s1,
    totals: () =>
      projectSessionTiming(store.getState().piRpc.sessions.s1.sessionTiming, f.clock.now()),
    measurement: (sequence: number) =>
      f.handlers.handleProgress!({
        sessionId: "s1",
        eventType: "response_measurement",
        measurement: measurementFixture({ sequence }),
      }),
  };
}

function streamChunk(f: Awaited<ReturnType<typeof timingFixture>>, kind: string) {
  if (kind === "text") f.handlers.handleText!({ sessionId: "s1", delta: "text" });
  else if (kind === "thinking") f.handlers.handleThinking!({ sessionId: "s1", delta: "thinking" });
  else
    f.handlers.handleToolCallUpdate!({ sessionId: "s1", id: "args", name: "read", input: "args" });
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
  it("invalidates the activity identity epoch on confirmed same-path Resume, never cancelled navigation", async () => {
    const f = await timingFixture();
    f.store.dispatch(
      piRpcSlice.actions.activityHistoryRequested({
        sessionId: "s1",
        requestId: "old-read",
        sessionPath: "/saved",
      }),
    );
    const response = {
      sessionId: "s1",
      command: "switch_session",
      success: true,
      data: { cancelled: true },
    };
    f.handlers.handleResponse!(response);
    expect(f.session().activityHistoryRequest?.requestId).toBe("old-read");
    f.handlers.handleResponse!({ ...response, data: { cancelled: false } });
    expect(f.session().activityHistoryRequest).toBeUndefined();
    expect(f.session().activityRange).toBeUndefined();
    f.workflow.dispose();
  });
  it.each(["before", "after", "none"])(
    "correlates handled input with extension activity %s acknowledgment",
    async (extension) => {
      const f = fixture();
      const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
      store.dispatch(sessionConnecting("s1"));
      store.dispatch(sessionConnecting("s2"));
      f.context.facts = createSessionFacts(store.dispatch as AppDispatch);
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
      store.dispatch(userInputSent({ sessionId: "s1", text: "/handled" }));
      store.dispatch(promptSubmitted({ sessionId: "s1", requestId: "input-1" }));
      const response = {
        sessionId: "s1",
        command: "prompt",
        responseId: "input-1",
        success: true,
        data: { disposition: "handled" },
      };
      for (const change of [
        { responseId: "foreign" },
        { sessionId: "s2" },
        { command: "steer" },
        { data: {} },
        { data: { disposition: "unknown" } },
      ]) {
        f.handlers.handleResponse!({ ...response, ...change });
        expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
      }
      if (extension === "before") f.handlers.handleAgentStart!({ sessionId: "s1" });
      f.handlers.handleResponse!(response);
      expect(store.getState().piRpc.sessions.s1.isRunning).toBe(extension === "before");
      if (extension === "after") f.handlers.handleAgentStart!({ sessionId: "s1" });
      f.handlers.handleResponse!(response);
      expect(store.getState().piRpc.sessions.s1.isRunning).toBe(extension !== "none");
      expect(
        store
          .getState()
          .piRpc.sessions.s1.activityLog.some(
            (e) => e.type === "user-input" && e.text === "/handled",
          ),
      ).toBe(true);
      expect(f.effects.flushGitSync).not.toHaveBeenCalled();
      if (extension === "none") {
        store.dispatch(promptSubmitted({ sessionId: "s1", requestId: "input-2" }));
        f.handlers.handleResponse!(response);
        expect(store.getState().piRpc.sessions.s1.pendingInputId).toBe("input-2");
      }
      workflow.dispose();
      f.retained.handleResponse!({ ...response, responseId: "input-2" });
      if (extension === "none")
        expect(store.getState().piRpc.sessions.s1.pendingInputId).toBe("input-2");
      expect(store.getState().piRpc.sessions.s2.isRunning).toBe(false);
    },
  );

  it.each(["started", "queued"])(
    "%s acceptance is not completion or queue arithmetic",
    async (disposition) => {
      const f = fixture();
      const store = configureStore({ reducer: { piRpc: piRpcSlice.reducer } });
      store.dispatch(sessionConnecting("s1"));
      store.dispatch(promptSubmitted({ sessionId: "s1", requestId: "input" }));
      f.context.facts = createSessionFacts(store.dispatch as AppDispatch);
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleResponse!({
        sessionId: "s1",
        command: "prompt",
        responseId: "input",
        success: true,
        data: { disposition },
      });
      expect(store.getState().piRpc.sessions.s1.isRunning).toBe(true);
      expect(f.effects.flushGitSync).not.toHaveBeenCalled();
      expect(store.getState().piRpc.sessions.s1.activityLog).toEqual([]);
      workflow.dispose();
    },
  );

  it("settled cancellation uses the existing abort projection once and flushes once", async () => {
    const f = await timingFixture();
    f.handlers.handleDone!({ sessionId: "s2", aborted: true });
    expect(f.session().isRunning).toBe(true);
    f.handlers.handleDone!({ sessionId: "s1", aborted: true });
    f.handlers.handleDone!({ sessionId: "s1", aborted: true });
    f.handlers.handleStatus!({ sessionId: "s1", status: "idle" });
    expect(f.session().isRunning).toBe(false);
    expect(
      f
        .session()
        .activityLog.filter((e) => e.type === "status" && e.status === "Operation aborted"),
    ).toHaveLength(1);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    f.workflow.dispose();
  });
  it.each(["new_session", "switch_session", "resume_session", "fork", "clone"])(
    "clears context on %s and explicit same-path logical identity replacement",
    async (command) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      const respond = (command: string, data: unknown, success = true) =>
        f.handlers.handleResponse!({ sessionId: "s1", command, data, success });
      const samples = () => f.present.filter((event) => event.kind === "contextPct");
      respond("get_state", { sessionId: "A", sessionFile: "/same" });
      respond("get_session_stats", { contextUsage: { percent: 42 } });
      respond(command, {}, false);
      expect(samples()).toEqual([{ kind: "contextPct", value: 42 }]);
      respond(command, {});
      expect(samples().at(-1)).toEqual({ kind: "contextPct", value: 0 });
      respond("get_session_stats", {
        sessionId: "A",
        sessionFile: "/same",
        contextUsage: { percent: 99 },
      });
      respond("get_state", undefined);
      respond("get_session_stats", { contextUsage: { percent: 99 } });
      expect(samples().at(-1)).toEqual({ kind: "contextPct", value: 0 });
      respond("get_state", { sessionId: "A", sessionFile: "/same" });
      respond("get_session_stats", { contextUsage: { percent: 42 } });
      respond("get_state", { sessionId: "B", sessionFile: "/same" });
      expect(samples().at(-1)).toEqual({ kind: "contextPct", value: 0 });
      workflow.dispose();
    },
  );

  it("retains a stats-first sample through initial identity discovery and partial state refresh", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    const respond = (command: string, data: unknown) =>
      f.handlers.handleResponse!({ sessionId: "s1", command, data, success: true });
    respond("get_session_stats", { contextUsage: { percent: 42 } });
    respond("get_state", { sessionId: "A", sessionFile: "/A" });
    respond("get_state", undefined);
    respond("get_state", { sessionId: "A" });
    respond("get_state", { sessionFile: "/A" });
    respond("get_session_stats", {
      sessionId: "foreign",
      sessionFile: "/A",
      contextUsage: { percent: 99 },
    });
    respond("get_session_stats", undefined);
    expect(f.present.filter((event) => event.kind === "contextPct")).toEqual([
      { kind: "contextPct", value: 42 },
    ]);
    workflow.dispose();
  });

  it("waits for every listener and attachment before receipt effects, with retained baseline exclusions", async () => {
    const f = fixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      24,
    );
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
    const f = fixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      24,
    );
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
    const f = fixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      24,
    );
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
      expect(responseMeasurementLabels(f.session().responseMeasurement!, 1000)).toEqual(
        responseMeasurementLabels(
          { measurement: measurementFixture(), receivedAt: receiptOffset },
          1000,
        ),
      );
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
    expect(values()).toHaveLength(0);
    response("get_state", { sessionId: "saved", sessionFile: "/saved" });
    response("get_session_stats", { sessionId: "saved", sessionFile: "/saved", tokens: usage });
    expect(lastUsage()).toEqual({ kind: "sessionUsage", sessionPath: "/saved", value: usage });
    response("get_session_stats", { sessionId: "saved", sessionFile: "/saved", tokens: usage });
    expect(lastUsage()?.value).toEqual(usage);
    const count = values().length;
    const costsBeforeForeign = f.present.filter((p) => p.kind === "sessionCost").length;
    response("get_session_stats", {
      sessionId: "foreign",
      sessionFile: "/foreign",
      tokens: usage,
      cost: 999,
    });
    expect(f.present.filter((p) => p.kind === "sessionCost")).toHaveLength(costsBeforeForeign);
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
      "textReceived",
      "thinkingReceived",
      "responsePhaseChanged",
      "messageFinalized",
    ]);
    expect(f.published[1].payload).toEqual({ sessionId: "s1", delta: "a" });
    expect(f.published[2].payload).toEqual({ sessionId: "s1", delta: "b" });
    expect(f.published[5].payload).toMatchObject({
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
    reply(f, "probe-1");
    reply(f, undefined);
    reply(f, "unrelated");
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    reply(f, "probe-2");
    reply(f, "probe-2");
    f.handlers.handleDone!({ sessionId: "s1" });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    await f.clock.advance(150);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(2);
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
      if (boundary !== "compaction") await f.clock.advance(30_000);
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

  it.each(["event-first", "response-first", "response-only"])(
    "coalesces correlated manual outcomes: %s",
    async (order) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      f.compactionRequests.requested("compact-1");
      const start = { sessionId: "s1", reason: "manual", recoverySequence: 10 };
      const end = { ...start, recoverySequence: 11, result: { summary: "fixture" } };
      const response = {
        sessionId: "s1",
        command: "compact",
        responseId: "compact-1",
        success: true,
        data: end.result,
      };
      if (order !== "response-only") f.handlers.handleCompactionStart!(start);
      if (order === "event-first") f.handlers.handleCompactionEnd!(end);
      f.handlers.handleResponse!(response);
      f.handlers.handleResponse!(response);
      if (order !== "response-only") f.handlers.handleCompactionEnd!(end);
      expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
      expect(f.effects.probeState).toHaveBeenCalledTimes(1);
      reply(f, "probe-1");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      workflow.dispose();
    },
  );

  it.each(["failure", "cancel", "unknown"])(
    "reconciles manual %s without claiming success",
    async (kind) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason: "manual",
        ...(kind === "failure"
          ? { errorMessage: "bad api_key=secret" }
          : kind === "cancel"
            ? { aborted: true }
            : {}),
      });
      const outcomes = f.published.filter((e) => e.kind === "compactionEnded");
      expect(outcomes).toHaveLength(1);
      expect(JSON.stringify(outcomes)).not.toContain("secret");
      if (kind === "unknown") expect(outcomes[0].payload).toMatchObject({ outcomeUnknown: true });
      reply(f, "probe-1");
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
      workflow.dispose();
    },
  );

  it("rejects stale/foreign compaction receipts across back-to-back episodes", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    const start = { sessionId: "s1", reason: "manual", recoverySequence: 1 };
    const end = { ...start, recoverySequence: 2, result: { summary: "fixture" } };
    f.compactionRequests.requested("old");
    f.handlers.handleCompactionStart!(start);
    f.handlers.handleCompactionEnd!(end);
    reply(f, "probe-1");
    f.compactionRequests.requested("new");
    f.handlers.handleCompactionStart!({ ...start, recoverySequence: 3 });
    f.handlers.handleCompactionEnd!(end);
    f.handlers.handleCompactionEnd!({ ...end, sessionId: "foreign", recoverySequence: 99 });
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "compact",
      responseId: "old",
      success: false,
      data: {},
      error: "old failure",
    });
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
    f.handlers.handleCompactionEnd!({ ...end, recoverySequence: 4 });
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(2);
    f.handlers.handleText!({ sessionId: "s1", delta: "new work" });
    reply(f, "probe-2");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    f.handlers.handleDone!({ sessionId: "s1" });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(2);
    workflow.dispose();
  });

  it.each([{ isStreaming: true }, { isCompacting: true }, { pendingMessageCount: 1 }])(
    "preserves actual activity after manual end: %j",
    async (active) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason: "manual",
        result: { summary: "fixture" },
      });
      reply(f, "probe-1", { ...inactiveState, ...active });
      expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(0);
      workflow.dispose();
    },
  );

  it.each(["error", "switch"])("invalidates pending manual response on %s", async (boundary) => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.compactionRequests.requested("compact-1");
    if (boundary === "error")
      f.handlers.handleError!({ sessionId: "s1", message: "Terminal fixture error" });
    else {
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleResponse!({
        sessionId: "s1",
        command: "switch_session",
        success: true,
        data: { cancelled: false },
      });
      expect(f.present.at(-1)).toEqual({ kind: "compactionLabel", value: null });
    }
    const before = f.published.length;
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "compact",
      responseId: "compact-1",
      success: true,
      data: { summary: "old" },
    });
    f.handlers.handleCompactionEnd!({
      sessionId: "s1",
      reason: "manual",
      result: { summary: "old" },
    });
    expect(f.published).toHaveLength(before);
    expect(f.effects.probeState).not.toHaveBeenCalled();
    workflow.dispose();
  });

  it.each(["disconnect", "dispose", "done"])(
    "discards request and probe correlation on %s",
    async (boundary) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      f.compactionRequests.requested("compact-1");
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      f.handlers.handleCompactionEnd!({
        sessionId: "s1",
        reason: "manual",
        result: { summary: "fixture" },
      });
      if (boundary === "disconnect")
        f.handlers.handleStatus!({ sessionId: "s1", status: "disconnected" });
      else if (boundary === "done") f.handlers.handleDone!({ sessionId: "s1" });
      else workflow.dispose();
      const before = f.published.length;
      f.retained.handleResponse!({
        sessionId: "s1",
        command: "compact",
        responseId: "compact-1",
        success: false,
        data: {},
        error: "late",
      });
      f.retained.handleResponse!({
        sessionId: "s1",
        command: "get_state",
        responseId: "probe-1",
        success: true,
        data: inactiveState,
      });
      expect(f.published.length).toBe(before);
      workflow.dispose();
    },
  );

  it.each(["tool", "question"])(
    "keeps %s liveness across manual cancellation",
    async (boundary) => {
      const f = fixture();
      const workflow = f.start();
      await workflow.ready;
      f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
      if (boundary === "tool")
        f.handlers.handleToolUse!({ sessionId: "s1", id: "t", name: "bash", input: {} });
      else f.handlers.handleQuestion!({ sessionId: "s1", id: "q", method: "confirm" });
      f.handlers.handleCompactionEnd!({ sessionId: "s1", reason: "manual", aborted: true });
      expect(f.effects.probeState).not.toHaveBeenCalled();
      expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
      workflow.dispose();
    },
  );

  it("retains sequenced standalone overflow exhaustion without duplicate diagnostics", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    const failure = {
      sessionId: "s1",
      reason: "overflow",
      errorMessage: "Recovery exhausted",
      recoverySequence: 10,
    };
    f.handlers.handleCompactionEnd!(failure);
    f.handlers.handleCompactionEnd!(failure);
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
    expect(f.published.some((e) => e.kind === "turnIdle")).toBe(false);
    workflow.dispose();
  });

  it("reconciles a correlated compact rejection before any start, never from a foreign reply", async () => {
    const f = fixture();
    const workflow = f.start();
    await workflow.ready;
    f.compactionRequests.requested("compact-1");
    const response = {
      sessionId: "s1",
      command: "compact",
      responseId: "compact-1",
      success: false,
      data: {},
      error: "Nothing to compact",
    };
    f.handlers.handleResponse!({ ...response, responseId: "old" });
    expect(f.effects.probeState).not.toHaveBeenCalled();
    f.handlers.handleResponse!(response);
    expect(f.published).toContainEqual({
      kind: "compactionEnded",
      payload: expect.objectContaining({ errorMessage: "Nothing to compact" }),
    });
    reply(f, "probe-1");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    workflow.dispose();
  });

  it("promptly probes manual completion and settles only on fresh inactivity, once", async () => {
    const f = fixture({}, 7);
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "manual" });
    f.handlers.handleCompactionEnd!({
      sessionId: "s1",
      reason: "manual",
      result: { summary: "fixture" },
    });
    expect(f.effects.probeState).toHaveBeenCalledTimes(1);
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(0);
    reply(f, "ordinary-refresh");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(0);
    reply(f, "probe-1");
    f.handlers.handleDone!({ sessionId: "s1" });
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(f.effects.refreshStats).toHaveBeenCalledTimes(1);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    workflow.dispose();
  });

  it("does not settle continuing work on compaction cancellation or duplicate end", async () => {
    const f = fixture({}, 7);
    const workflow = f.start();
    await workflow.ready;
    f.handlers.handleCompactionStart!({ sessionId: "s1", reason: "overflow" });
    const end = { sessionId: "s1", reason: "overflow", aborted: true, willRetry: true };
    f.handlers.handleCompactionEnd!(end);
    f.handlers.handleCompactionEnd!(end);
    expect(f.published.filter((e) => e.kind === "compactionEnded")).toHaveLength(1);
    expect(f.published.filter((e) => e.kind === "agentIdle")).toHaveLength(0);
    expect(f.effects.probeState).not.toHaveBeenCalled();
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
    reply(f, "probe-1");
    expect(f.published.filter((e) => e.kind === "turnIdle")).toHaveLength(1);
    expect(JSON.stringify(f.published)).not.toContain("reconciling missed settlement");
    workflow.dispose();
  });

  it("coalesces tool previews and carries the result diff inline", async () => {
    const f = fixture({}, 7);
    const workflow = f.start();
    await workflow.ready;
    for (const input of ["{", '{"path":"a"}'])
      f.handlers.handleToolCallUpdate!({ sessionId: "s1", id: "tool", name: "write", input });
    await f.clock.advance(16);
    expect(f.published.filter((e) => e.kind === "toolCallUpdate")).toEqual([
      {
        kind: "toolCallUpdate",
        payload: { sessionId: "s1", id: "tool", name: "write", input: "{" },
      },
      {
        kind: "toolCallUpdate",
        payload: { sessionId: "s1", id: "tool", name: "write", input: '{"path":"a"}' },
      },
    ]);
    const diffPayload = { before: "", after: "a" };
    f.handlers.handleToolResult!({
      sessionId: "s1",
      cockpitSessionId: 7,
      toolUseId: "tool",
      content: "ok",
      isError: false,
      diffPayload,
    });
    expect(f.published).toContainEqual({
      kind: "toolUseEnded",
      payload: expect.objectContaining({ diffPayload }),
    });
    workflow.dispose();
  });

  it("measures three settled idle origins over a 60 second deterministic window", async () => {
    const fixtures = Array.from({ length: 3 }, () =>
      fixture({ reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) }, 7),
    );
    const workflows = fixtures.map((f) => f.start());
    await Promise.all(workflows.map((workflow) => workflow.ready));
    for (const f of fixtures) await f.clock.advance(60_000);
    const calls = fixtures.map((f) => vi.mocked(f.effects.reconcileReceipts).mock.calls.length);
    console.info("T1571 idle snapshot calls, 3 origins / 60s:", calls);
    expect(calls).toEqual([1, 1, 1]);
    workflows.forEach((workflow) => workflow.dispose());
  });

  it("bounds receipt backpressure and stops after 30 failures", async () => {
    const pending = deferred<{ capable: boolean; outstanding: boolean }>();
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
    const reconcileReceipts = vi
      .fn()
      .mockResolvedValueOnce({ capable: true, outstanding: true })
      .mockResolvedValue({ capable: false, outstanding: false });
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
    const pending = deferred<{ capable: boolean; outstanding: boolean }>();
    const f = fixture({ reconcileReceipts: () => pending.promise }, 7);
    const workflow = f.start();
    await workflow.ready;
    workflow.dispose();
    pending.resolve({ capable: true, outstanding: false });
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
    const f = fixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: false })) },
      7,
    );
    const fail = () => {
      throw new Error("observation failure");
    };
    f.context.observations = {
      liveness: { start: fail, finish: fail, active: fail, dispose: fail },
    };
    const workflow = f.start();
    await workflow.ready;
    await f.clock.advance(1000);
    expect(f.effects.reconcileReady).toHaveBeenCalledTimes(1);
    f.handlers.handleAgentStart!({ sessionId: "s1" });
    await f.clock.advance(30_000);
    expect(f.effects.probeState).toHaveBeenCalledTimes(1);
    workflow.dispose();
    expect(f.clock.jobs.size).toBe(0);
    expect(f.errors).not.toHaveBeenCalled();
  });

  it("coalesces notification bursts during a drain and rejects foreign/disposed hints", async () => {
    const pending = deferred<{ capable: boolean; outstanding: boolean }>();
    const reconcileReceipts = vi
      .fn()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ capable: true, outstanding: false });
    const f = fixture({ reconcileReceipts }, 7);
    const workflow = f.start();
    await workflow.ready;
    for (let i = 0; i < 1000; i++)
      f.handlers.handlePublicationAvailable!({ sessionId: "s1", available: true });
    expect(reconcileReceipts).toHaveBeenCalledTimes(1);
    pending.resolve({ capable: true, outstanding: false });
    await settle();
    await f.clock.advance(0);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    await f.clock.advance(60_000);
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    f.handlers.handlePublicationAvailable!({ sessionId: "foreign", available: true });
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    workflow.dispose();
    f.retained.handlePublicationAvailable!({ sessionId: "s1", available: true });
    expect(reconcileReceipts).toHaveBeenCalledTimes(2);
    expect(f.clock.jobs.size).toBe(0);
    expect(f.observations.snapshot().some((cell) => cell.jobId === "session-receipts")).toBe(false);
  });

  it("bounds outstanding recovery and rearms only on a new publication hint", async () => {
    const f = fixture(
      { reconcileReceipts: vi.fn(async () => ({ capable: true, outstanding: true })) },
      7,
    );
    const workflow = f.start();
    await workflow.ready;
    await f.clock.advance(120_000);
    expect(f.effects.reconcileReceipts).toHaveBeenCalledTimes(30);
    expect(f.effects.receiptUnavailable).toHaveBeenCalledTimes(1);
    f.handlers.handleDone!({ sessionId: "s1" });
    await f.clock.advance(60_000);
    expect(f.effects.reconcileReceipts).toHaveBeenCalledTimes(30);
    f.handlers.handlePublicationAvailable!({ sessionId: "s1", available: true });
    await settle();
    expect(f.effects.reconcileReceipts).toHaveBeenCalledTimes(31);
    workflow.dispose();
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
