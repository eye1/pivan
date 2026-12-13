import { vi } from "vitest";
import {
  createSessionEventMemory,
  createSessionEventWorkflow,
  type SessionClock,
  type SessionEventContext,
  type SessionEventSource,
  type SessionEffects,
  type SessionFacts,
  type SessionPresentation,
} from "../../features/session-events/application";
import { createSessionFacts } from "../../features/session-events/events/factsAdapter";
import {
  sessionConnecting,
  sessionStatusSnapshotUpdated,
} from "../../features/session-interaction/state/piRpcSlice";
import { createCompactionRequestTracker } from "../../shared/pi";
import { createObservationRegistry } from "../../shared/schedulerObservations";
import { createTestStore } from "./store";
import { createSessionEventContext } from "../../features/session-events/index";
import { createPiRpcEventRouter as createRouter } from "../../features/session-events/application/router";
import { createSessionRoutingState } from "../../features/session-events/application/contracts";
import { handlePiRpcResponse as handleResponse } from "../../features/session-events/application/response";
import type { PiRpcResponsePayload } from "../../types/piRpc";

type Options = Parameters<typeof createSessionEventContext>[0];
export function handlePiRpcResponse(
  options: Pick<Options, "sessionId" | "dispatch" | "setters" | "setRpcCommands"> & {
    payload: PiRpcResponsePayload;
    runActive?: boolean;
  },
) {
  const context = createSessionEventContext({
    ...options,
    cockpitSessionId: null,
    setWorkspaceCommands: () => {},
  });
  handleResponse({ ...context, payload: options.payload, runActive: options.runActive });
}

export function createPiRpcEventRouter(
  options: Options & {
    isCancelled(): boolean;
    runGitSync(phase: "start" | "turn-done"): void;
  },
) {
  return createRouter({
    ...createSessionEventContext(options),
    state: createSessionRoutingState(),
    isCancelled: options.isCancelled,
    runGitSync: options.runGitSync,
  });
}

type SessionEventRouter = { [K in keyof SessionEventSource]: Parameters<SessionEventSource[K]>[0] };

class WorkflowClock implements SessionClock {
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
      await settleWorkflowEffects();
    }
    this.time = end;
  }
}
export async function settleWorkflowEffects() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export const sessionEventKeys = [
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
export function sessionEventSourceFixture() {
  const handlers: Partial<SessionEventRouter> = {};
  const retained: Partial<SessionEventRouter> = {};
  const order: string[] = [];
  const source = Object.fromEntries(
    sessionEventKeys.map((key) => [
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
export function sessionWorkflowFixture(
  overrides: Partial<SessionEffects> = {},
  cockpitSessionId: number | null = null,
) {
  const clock = new WorkflowClock();
  const published: Array<{ kind: string; payload: unknown }> = [];
  const present: SessionPresentation[] = [];
  const store = createTestStore();
  store.dispatch(sessionConnecting("s1"));
  const facts = createSessionFacts(store.dispatch);
  for (const kind of Object.keys(facts) as Array<keyof SessionFacts>) {
    const publish = facts[kind];
    vi.spyOn(facts, kind).mockImplementation((...args: unknown[]) => {
      published.push({ kind, payload: args[0] });
      Reflect.apply(publish, undefined, args);
    });
  }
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
    present: (fact) => {
      present.push(fact);
      if (fact.kind === "contextPct")
        store.dispatch(sessionStatusSnapshotUpdated({ sessionId: "s1", contextPct: fact.value }));
    },
  };
  const transport = sessionEventSourceFixture();
  const ready = vi.fn(() => transport.order.push("ready"));
  const errors = vi.fn();
  const memory = createSessionEventMemory();
  const start = () => createSessionEventWorkflow(context, transport.source, memory, ready, errors);
  return {
    store,
    session: () => store.getState().piRpc.sessions.s1,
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

export async function openSessionWorkflow(...options: Parameters<typeof sessionWorkflowFixture>) {
  const f = sessionWorkflowFixture(...options);
  const workflow = f.start();
  await workflow.ready;
  return { ...f, workflow };
}

export const inactiveState = { isStreaming: false, isCompacting: false, pendingMessageCount: 0 };
export function replyToProbe(
  f: ReturnType<typeof sessionWorkflowFixture>,
  responseId: unknown,
  data: unknown = inactiveState,
) {
  f.handlers.handleResponse!({
    sessionId: "s1",
    command: "get_state",
    success: true,
    responseId,
    data,
  });
}
