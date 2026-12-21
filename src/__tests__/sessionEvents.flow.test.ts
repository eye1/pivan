import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSessionEventMemory,
  createSessionEventWorkflow,
  type SessionEffects,
} from "../features/session-events/application";
import { createStartGitSync } from "../features/session-events/application/startGitSync";
import { createSessionFacts } from "../features/session-events/events/factsAdapter";
import { selectWorkspaceGitSyncTarget } from "../features/git/state/gitSelectors";
import {
  activityLoaded,
  piRpcSlice,
  promptSubmitted,
  userInputSent,
  sessionConnecting,
} from "../features/session-interaction/state/piRpcSlice";
import { gitSyncDiagnosticSet } from "../features/git/state/gitSlice";
import { createTestStore } from "./factories/store";
import { receiveGitBackgroundFixture } from "./factories/gitBackground";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/workspace";

import {
  deferred,
  openSessionWorkflow,
  sessionEventSourceFixture,
  settleWorkflowEffects,
} from "./factories/sessionEventAdapterHarness";
import { measurementFixture } from "./factories/piResponseMeasurement";
import type { PiSessionDelivery } from "../shared/piSessionDelivery";

const sessionId = "session-a";
const origin = { sessionId };
const releases: Array<() => void> = [];

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  releases.splice(0).forEach((release) => release());
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function open(cockpitSessionId: number | null = 7) {
  const store = createTestStore();
  store.dispatch(sessionConnecting(sessionId));
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  receiveGitBackgroundFixture(store.dispatch);
  const { handlers, retained, source } = sessionEventSourceFixture();
  const ports: Parameters<typeof createStartGitSync>[0] = {
    readRequest: () => selectWorkspaceGitSyncTarget(store.getState()),
    readDiagnostic: () => store.getState().git.currentGitSyncDiagnostic,
    start: vi.fn(async () => "up to date"),
    publishIssue: vi.fn(),
    clearDiagnostic: vi.fn(),
    refreshStatus: vi.fn(),
  };
  let probe = 0;
  const effects = {
    ...createStartGitSync(ports, "/ws"),
    contextUsageInvalidated: () => false,
    refreshSnapshot: vi.fn(() => 0),
    refreshStats: vi.fn(),
    refreshCommands: vi.fn(),
    refreshSettings: vi.fn(),
    probeState: vi.fn(() => ({ requestId: `probe-${++probe}`, sent: Promise.resolve() })),
    processGuidedTaskCreationEvidence: vi.fn(),
    persistKanbanSchedulerSessionCost: vi.fn(),
    persistGuidedCreatePlanningSessionCost: vi.fn(),
    reconcileReceipts: vi.fn(async () => ({ capable: false, outstanding: false })),
    reconcileReady: vi.fn(async () => {}),
    receiptUnavailable: vi.fn(),
    flushGitSync: vi.fn(),
  } satisfies SessionEffects;
  const present = vi.fn();
  const workflow = createSessionEventWorkflow(
    {
      sessionId,
      cockpitSessionId,
      facts: createSessionFacts(store.dispatch),
      present,
      effects,
      clock: {
        now: Date.now,
        timeout: setTimeout,
        clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        interval: setInterval,
        clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
        scheduleStreamFlush(callback) {
          const handle = setTimeout(callback, 16);
          return () => clearTimeout(handle);
        },
      },
    },
    source,
    createSessionEventMemory(),
    () => {},
    (error) => {
      throw error;
    },
  );
  releases.push(workflow.dispose);
  await vi.advanceTimersByTimeAsync(0);
  const session = () => store.getState().piRpc.sessions[sessionId];
  const intent = () => {
    const { selection, tabs, harness, uiPrefs } = store.getState();
    return [selection, tabs, harness.liveCockpitSessionId, uiPrefs.cockpitVisible];
  };
  return {
    store,
    handlers,
    retained,
    effects,
    ports,
    dispose: workflow.dispose,
    session,
    intent,
    present,
  };
}

it.each(["sessionUserMessageCount", "sessionCompactionCount"] as const)(
  "publishes saved %s only for the confirmed session identity",
  async (kind) => {
    const { handlers: h, retained, session, present, effects, dispose } = await open();
    const saved = { sessionId: "saved", sessionFile: "/saved" };
    const reply = (command: string, data: unknown, success = true) =>
      h.handleResponse!({ ...origin, command, data, success });
    const stats = (value: unknown, identity = saved) =>
      reply("get_session_stats", { ...identity, [kind]: value });
    const totals = () =>
      present.mock.calls.flatMap(([fact]) => (fact.kind === kind ? [fact.value] : []));
    stats(99);
    expect(totals()).toEqual([]);
    reply("get_state", saved);
    stats(2);
    stats(2);
    const foreign = { sessionId: "foreign", sessionFile: "/foreign" };
    stats(99, foreign);
    reply("get_session_stats", foreign, false);
    expect(totals().at(-1)).toBe(2);
    h.handleAgentStart!(origin);
    const compact = { ...origin, reason: "manual" };
    effects.refreshSnapshot.mockClear();
    h.handleCompactionStart!(compact);
    h.handleCompactionEnd!({ ...compact, result: { summary: "fixture" }, willRetry: true });
    expect(effects.refreshSnapshot).toHaveBeenCalledWith(sessionId);
    expect(totals().at(-1)).toBe(2);
    expect(session().isRunning).toBe(true);
    for (const end of [{ aborted: true, willRetry: true }, { errorMessage: "Failed" }]) {
      effects.refreshSnapshot.mockClear();
      h.handleCompactionStart!(compact);
      h.handleCompactionEnd!({ ...compact, ...end });
      expect(effects.refreshSnapshot).not.toHaveBeenCalled();
    }
    stats("2");
    expect(totals().at(-1)).toBeNull();
    stats(2);
    reply("get_session_stats", null, false);
    expect(totals().at(-1)).toBeNull();
    const next = { sessionId: "next", sessionFile: "/next" };
    stats(2);
    h.handleResponse!({
      ...origin,
      command: "get_state",
      data: next,
      success: true,
      responseId: "context-usage-1",
    });
    stats(99);
    expect(totals().at(-1)).toBeNull();
    stats(0, next);
    expect(totals().at(-1)).toBe(0);
    if (kind === "sessionUserMessageCount") {
      reply("new_session", {});
      expect(totals().at(-1)).toBeNull();
    }
    const before = totals();
    dispose();
    retained.handleResponse!({
      ...origin,
      command: "get_session_stats",
      success: true,
      data: { ...next, [kind]: 99 },
    });
    expect(totals()).toEqual(before);
  },
);

it.each(["prompt rejection", "runtime error"] as const)(
  "settles a terminal %s and flushes once",
  async (kind) => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    const { handlers: h, session, effects, present } = await open();
    const message = "Provider refused the request";
    if (kind === "prompt rejection")
      h.handleResponse!({
        ...origin,
        command: "prompt",
        success: false,
        data: {},
        error: { message },
      });
    else {
      h.handleText!({ ...origin, delta: "running" });
      h.handleCompactionStart!({ ...origin, reason: "manual" });
      h.handleError!({ ...origin, message });
    }
    expect(session()).toMatchObject({ status: "error", error: message, isRunning: false });
    expect(effects.flushGitSync).toHaveBeenCalledExactlyOnceWith(sessionId);
    expect(present).toHaveBeenCalledWith({ kind: "isCompacting", value: false });
    expect(present).toHaveBeenCalledWith({ kind: "compactionLabel", value: null });
  },
);

it.each([
  "You have hit your ChatGPT usage limit (plus plan). Try again in ~2624 min.",
  "Provided authentication token is expired.",
  "An unfamiliar provider refused this attempt",
])("retains partial text and settles a duplicated assistant failure once: %s", async (message) => {
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  const { handlers: h, store, session, effects } = await open();
  store.dispatch(sessionConnecting("foreign"));
  const data = {
    role: "assistant",
    content: [{ type: "text", text: "partial answer" }],
    stopReason: "error",
    errorMessage: message,
    timestamp: 100,
  };
  h.handleAgentStart!(origin);
  h.handleMessageEnd!({ ...origin, data });
  h.handleMessageEnd!({ ...origin, data });
  h.handleMessageEnd!({ sessionId: "foreign", data });
  h.handleAgentEnd!(origin);
  expect(session()).toMatchObject({ isRunning: true, error: message });
  expect(store.getState().piRpc.sessions.foreign.error).toBeNull();
  expect(effects.flushGitSync).not.toHaveBeenCalled();
  h.handleDone!(origin);
  h.handleStatus!({ ...origin, status: "idle" });
  h.handleResponse!({
    ...origin,
    command: "get_state",
    success: true,
    data: { isStreaming: false },
  });
  h.handleDone!(origin);
  expect(session()).toMatchObject({ isRunning: false, status: "error", error: message });
  const log = session().activityLog;
  expect(
    log.filter((entry) => entry.type === "status" && entry.status === `error: ${message}`),
  ).toHaveLength(1);
  expect(log).toContainEqual(expect.objectContaining({ type: "text", delta: "partial answer" }));
  expect(effects.flushGitSync).toHaveBeenCalledTimes(1);
});

it.each([false, true])(
  "keeps independent failed attempts and settles retry exhaustion=%s",
  async (exhausted) => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    const { handlers: h, session, store, effects } = await open();
    h.handleProgress!({
      ...origin,
      eventType: "extension_ui_request",
      message: "Extension refused",
    });
    expect(session().isRunning).toBe(false);
    h.handleAgentStart!(origin);
    for (const timestamp of [1, 2]) {
      h.handleMessageEnd!({
        ...origin,
        data: {
          role: "assistant",
          content: [],
          stopReason: "error",
          errorMessage: "Temporary refusal",
          timestamp,
        },
      });
      h.handleAgentEnd!({ ...origin, willRetry: true });
      h.handleProgress!({
        ...origin,
        eventType: "auto_retry_start",
        message: "Temporary refusal",
        attempt: timestamp,
        maxAttempts: 3,
      });
    }
    h.handleResponse!({
      ...origin,
      command: "prompt",
      data: null,
      success: false,
      error: "Cannot queue this prompt",
    });
    expect(session().isRunning).toBe(true);
    expect(effects.flushGitSync).not.toHaveBeenCalled();
    if (exhausted)
      h.handleProgress!({
        ...origin,
        eventType: "auto_retry_failed",
        message: "Retry exhausted",
        attempt: 3,
      });
    else
      h.handleMessageEnd!({
        ...origin,
        data: {
          role: "assistant",
          content: [{ type: "text", text: "Recovered" }],
          stopReason: "stop",
          timestamp: 3,
        },
      });
    h.handleDone!(origin);
    expect(
      session().activityLog.filter(
        (entry) => entry.type === "status" && entry.status === "error: Temporary refusal",
      ),
    ).toHaveLength(2);
    expect(session()).toMatchObject({
      status: exhausted ? "error" : "idle",
      error: exhausted ? expect.stringContaining("Retry exhausted") : null,
    });
    if (!exhausted) {
      store.dispatch(activityLoaded({ sessionId, entries: session().activityLog }));
      expect(session().error).toBeNull();
    }
    expect(effects.flushGitSync).toHaveBeenCalledTimes(1);
  },
);

it.each(["edit", "write"] as const)(
  "routes %s result diff and guided evidence without settling",
  async (name) => {
    const { handlers: h, session, effects } = await open();
    const input = { path: "src/a.ts", content: "updated" };
    const tool = { ...origin, id: "file", name };
    if (name === "edit") h.handleToolUse!({ ...tool, input });
    else h.handleToolCallUpdate!({ ...tool, input: JSON.stringify(input) });
    const diffPayload = { before: name === "edit" ? "original" : "", after: "updated" };
    h.handleToolResult!({
      ...origin,
      cockpitSessionId: 7,
      toolUseId: "file",
      content: "ok",
      isError: false,
      diffPayload,
    });
    h.handleQuestion!({ ...origin, id: "q", method: "select", options: ["a"] });
    expect(session().activityLog).toContainEqual(
      expect.objectContaining({
        type: "tool-result",
        toolUseId: "file",
        toolName: name,
        filePath: input.path,
        diffPayload,
      }),
    );
    expect(session().activeQuestion?.id).toBe("q");
    expect(session().isRunning).toBe(true);
    expect(effects.processGuidedTaskCreationEvidence).toHaveBeenCalledExactlyOnceWith({
      sessionId: 7,
      rpcSessionId: sessionId,
      toolName: name,
      toolInput: name === "edit" ? input : JSON.stringify(input),
      resultContent: "ok",
      isError: false,
    });
    expect(effects.flushGitSync).not.toHaveBeenCalled();
  },
);

it.each([
  { name: "assistant final", role: "assistant", text: "partial final" },
  { name: "empty assistant", role: "assistant", text: "" },
  { name: "durable assistant", role: "assistant", text: "from history", id: "msg-final-1" },
  { name: "operator echo", role: "user", text: "next prompt" },
])("routes $name message_end without settling", async ({ role, text, id }) => {
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  const { handlers: h, session, effects } = await open();
  h.handleText!({ ...origin, delta: "partial" });
  h.handleMessageEnd!({
    ...origin,
    data: { id, role, content: text ? [{ type: "text", text }] : [] },
  });
  const entries = session().activityLog.filter((entry) => entry.type === "text");
  if (role === "user") expect(entries).toEqual([expect.objectContaining({ delta: "partial" })]);
  else if (text)
    expect(entries).toEqual([
      expect.objectContaining({
        delta: text,
        ...(id ? { assistantMessage: expect.objectContaining({ messageId: id }) } : {}),
      }),
    ]);
  else expect(entries).toEqual([]);
  expect(session().isRunning).toBe(true);
  expect(effects.flushGitSync).not.toHaveBeenCalled();
  expect(effects.refreshStats).toHaveBeenCalledWith(sessionId);
});

it("accepts an idle hint at rest but disconnects active work without projecting an idle settlement", async () => {
  const { handlers: h, session, effects, store, intent } = await open();
  const before = intent();
  const idle = { ...origin, status: "idle" };
  effects.refreshSnapshot.mockClear();
  h.handleStatus!(idle);
  h.handleStatus!(idle);
  expect(session()).toMatchObject({ status: "idle", isRunning: false });
  expect(effects.refreshSnapshot).toHaveBeenCalledExactlyOnceWith(sessionId);
  h.handleText!({ ...origin, delta: "working" });
  h.handleStatus!(idle);
  expect(session().isRunning).toBe(true);
  const refreshes = effects.refreshSnapshot.mock.calls.length;
  h.handleStatus!({ ...origin, status: "disconnected" });
  expect(session()).toMatchObject({ status: "disconnected", isRunning: false });
  expect(effects.refreshSnapshot).toHaveBeenCalledTimes(refreshes);
  expect(store.getState().harness.sessionStatuses[7]).toBeUndefined();
  expect(intent()).toEqual(before);
});

it.each(["1", ""])(
  "gates Git start and each turn's single flush plus timed retry (dev flag %j)",
  async (flag) => {
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", flag);
    const { handlers: h, session, effects, ports } = await open();
    h.handleStatus!({ ...origin, status: "connected" });
    expect(ports.start).toHaveBeenCalledTimes(flag ? 1 : 0);
    for (const [turn, delta] of ["First", "Deferred follow-up"].entries()) {
      h.handleAgentStart!(origin);
      h.handleText!({ ...origin, delta });
      h.handleAgentEnd!(origin);
      h.handleStatus!({ ...origin, status: "idle" });
      expect(session().isRunning).toBe(true);
      expect(effects.flushGitSync).toHaveBeenCalledTimes(flag ? turn * 2 : 0);
      h.handleDone!(origin);
      h.handleDone!(origin);
      expect(session().isRunning).toBe(false);
      await vi.advanceTimersByTimeAsync(149);
      expect(effects.flushGitSync).toHaveBeenCalledTimes(flag ? turn * 2 + 1 : 0);
      await vi.advanceTimersByTimeAsync(1);
      expect(effects.flushGitSync).toHaveBeenCalledTimes(flag ? (turn + 1) * 2 : 0);
    }
    if (flag) expect(effects.flushGitSync).toHaveBeenLastCalledWith(sessionId);
  },
);

it.each([
  ["success", "dispose"],
  ["failure", "dispose"],
  ["success", "workspace change"],
  ["failure", "workspace change"],
] as const)("ignores a late Git %s after %s", async (outcome, boundary) => {
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  const { store, handlers, ports, dispose } = await open();
  let resolve!: (value: string) => void;
  let reject!: (error: Error) => void;
  vi.mocked(ports.start).mockReturnValueOnce(
    new Promise((done, fail) => {
      resolve = done;
      reject = fail;
    }),
  );
  handlers.handleStatus!({ ...origin, status: "connected" });
  expect(ports.start).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ workspaceRoot: "/ws" }),
  );
  if (boundary === "dispose") dispose();
  else {
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/another" })));
    receiveGitBackgroundFixture(store.dispatch, {
      workspaceRoot: "/another",
      generation: 2,
      sequence: 2,
    });
  }
  store.dispatch(
    gitSyncDiagnosticSet({
      source: "pi-start",
      severity: "warning",
      message: "Newer diagnostic",
      retryable: false,
      updatedAt: 123,
    }),
  );
  const before = store.getState();
  if (outcome === "success") resolve("up to date");
  else reject(new Error("Old sync failed"));
  await vi.advanceTimersByTimeAsync(0);
  expect(ports.publishIssue).not.toHaveBeenCalled();
  expect(ports.clearDiagnostic).not.toHaveBeenCalled();
  expect(ports.refreshStatus).not.toHaveBeenCalled();
  expect(store.getState()).toBe(before);
});

it("classifies a start-sync index.lock collision as retryable", async () => {
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  const { handlers, ports } = await open();
  const message = "fatal: Unable to create 'C:\\ws\\.git\\index.lock': File exists.";
  vi.mocked(ports.start).mockRejectedValueOnce(new Error(message));
  handlers.handleStatus!({ ...origin, status: "connected" });
  await vi.advanceTimersByTimeAsync(0);
  expect(ports.publishIssue).toHaveBeenCalledExactlyOnceWith({
    severity: "error",
    message: `Pi git sync failed: ${message}`,
    retryable: true,
  });
  expect(ports.refreshStatus).toHaveBeenCalledOnce();
});

it("publishes a Kanban stop notice and refreshes originating thinking without restarting or navigating", async () => {
  const { handlers: h, retained, session, intent, dispose, effects, present } = await open();
  const before = intent();
  effects.refreshSnapshot.mockClear();
  const snapshot = {
    command: "get_state",
    success: true,
    data: { model: { provider: "p", id: "A", contextWindow: 200000 } },
  };
  const thinking = { eventType: "thinking_level_changed", message: "changed" };
  h.handleResponse!({ ...snapshot, sessionId: "foreign" });
  h.handleProgress!({ ...thinking, sessionId: "foreign" });
  expect(present).not.toHaveBeenCalled();
  h.handleResponse!({ ...origin, ...snapshot });
  h.handleProgress!({ ...origin, ...thinking });
  const notice = "Stopped 3 times without a recorded blocker.";
  h.handleProgress!({ ...origin, eventType: "kanban_auto_continue", message: notice });
  expect(session().isRunning).toBe(false);
  expect(session().activityLog).toContainEqual(
    expect.objectContaining({ type: "status", status: notice }),
  );
  expect(present).toHaveBeenCalledWith({
    kind: "currentModel",
    value: "p/A",
    contextWindow: 200000,
  });
  dispose();
  const count = present.mock.calls.length;
  retained.handleResponse!({ ...origin, ...snapshot });
  retained.handleProgress!({ ...origin, ...thinking });
  expect(present).toHaveBeenCalledTimes(count);
  expect(effects.refreshSnapshot).toHaveBeenCalledExactlyOnceWith(sessionId);
  expect(intent()).toEqual(before);
});

it("shows native task-session input as a notice without fabricating operator input or starting a turn", async () => {
  const { handlers, session, intent } = await open();
  const originalIntent = intent();
  const message = "Message from session coordinator (direction only, not operator consent)";
  const delivery: PiSessionDelivery = {
    inputs: [
      {
        kind: "message",
        sender: "coordinator",
        decision: false,
        text: "Review",
        raw: '{"text":"Review"}',
      },
    ],
  };
  const progress = { eventType: "task_session_delivery", message, delivery };
  handlers.handleProgress!({ ...progress, sessionId: "foreign" });
  expect(session().activityLog).not.toContainEqual(expect.objectContaining({ status: message }));
  handlers.handleProgress!({ ...progress, ...origin });
  expect(
    session().activityLog.filter((entry) => entry.type === "status" && entry.status === message),
  ).toEqual([expect.objectContaining({ delivery })]);
  expect(session().activityLog.some((entry) => entry.type === "user-input")).toBe(false);
  expect(session().isRunning).toBe(false);
  expect(intent()).toEqual(originalIntent);
});

it("rejects expired quiet replies, recovers on a current reply and never navigates on exhaustion or manual restart", async () => {
  const { handlers: h, session, intent, effects } = await open();
  const before = intent();
  const idleReply = (responseId: string) =>
    h.handleResponse!({
      ...origin,
      command: "get_state",
      success: true,
      responseId,
      data: { isStreaming: false, isCompacting: false, pendingMessageCount: 0 },
    });
  h.handleAgentStart!(origin);
  h.handleText!({ ...origin, delta: "Complete answer" });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(effects.probeState).toHaveBeenCalledTimes(2);
  idleReply("probe-1");
  expect(session().isRunning).toBe(true);
  idleReply("probe-2");
  idleReply("probe-2");
  expect(session().isRunning).toBe(false);
  h.handleAgentStart!(origin);
  await vi.advanceTimersByTimeAsync(200_000);
  expect(effects.probeState).toHaveBeenCalledTimes(5);
  expect(session().isRunning).toBe(true);
  expect(
    session().activityLog.filter(
      (entry) => entry.type === "status" && entry.status.includes("after 3 checks"),
    ),
  ).toHaveLength(1);
  expect(session().activityLog).toContainEqual(
    expect.objectContaining({ type: "text", delta: "Complete answer" }),
  );
  h.handleResponse!({ ...origin, command: "abort", success: true, data: {} });
  h.handleAgentStart!(origin);
  await vi.advanceTimersByTimeAsync(30_000);
  idleReply("probe-5");
  expect(session().isRunning).toBe(true);
  idleReply("probe-6");
  expect(session().isRunning).toBe(false);
  expect(intent()).toEqual(before);
});

it.each([
  ["empty envelope", { content: [] }, '{\n  "content": []\n}', true],
  ["null", null, "", true],
  ["undefined", undefined, "", true],
  ["empty string", "", "", true],
  ["literal JSON", '{"content":[]}', '{"content":[]}', false],
  [
    "text-block JSON",
    { content: [{ type: "text", text: '{"content":[]}' }] },
    '{"content":[]}',
    false,
  ],
  ["whitespace", " \n ", " \n ", false],
  ...[
    ["image", { content: [{ type: "image", data: "image-bytes", mimeType: "image/png" }] }],
    ["empty text block", { content: [{ type: "text", text: "" }] }],
    ["error", { content: [], error: "failed" }],
    ["details", { content: [], details: { progress: 1 } }],
    ["unknown field", { content: [], custom: false }],
    ["unknown object", {}],
    ["array", []],
  ].map(([label, payload]) => [label, payload, JSON.stringify(payload, null, 2), false] as const),
] as const)(
  "preserves diagnostic serialization and Session output provenance for %s",
  async (_label, partialResult, content, empty) => {
    const { handlers: h, session } = await open();
    h.handleToolOutputUpdate!({ ...origin, toolUseId: "tool", name: "bash", partialResult });
    expect(session().isRunning).toBe(true);
    const entry = session().activityLog.find((item) => item.type === "tool-output-streaming");
    if (!entry || entry.type !== "tool-output-streaming") throw new Error("Missing tool output");
    expect(entry).toMatchObject({ toolUseId: "tool", content });
    expect(entry.sessionContent).toBe(empty ? "" : undefined);
  },
);

describe("event ingress and publication", () => {
  it.each(["fork", "clone"])(
    "keeps the native copy origin on %s and clears it on a later switch",
    async (command) => {
      const f = await openSessionWorkflow();
      const respond = (command: string, data: unknown) =>
        f.handlers.handleResponse!({ sessionId: "s1", command, data, success: true });
      respond("get_state", { sessionFile: "/saved" });
      const before = f.session();
      respond(command, { cancelled: true });
      expect(f.session()).toBe(before);
      respond(command, { cancelled: false });
      respond("get_state", { sessionFile: "/copy", forkedFromSessionFile: "/saved" });
      expect(f.session()).toMatchObject({
        activeSessionPath: "/copy",
        forkedFromSessionFile: "/saved",
      });
      respond("switch_session", { cancelled: false });
      respond("get_state", { sessionFile: "/unrelated" });
      expect(f.session().activeSessionPath).toBe("/unrelated");
      expect(f.session().forkedFromSessionFile).toBeUndefined();
      f.workflow.dispose();
    },
  );

  it("invalidates the activity identity epoch on confirmed same-path Resume, never cancelled navigation", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
    f.handlers.handleAgentStart!({ sessionId: "s1", eventType: "turn_start" });
    f.handlers.handleResponse!({
      sessionId: "s1",
      command: "get_state",
      success: true,
      data: { sessionFile: "/saved" },
    });
    f.store.dispatch(
      piRpcSlice.actions.activityHistoryRequested({
        sessionId: "s1",
        requestId: "old-read",
        sessionPath: "/saved",
      }),
    );
    const response = {
      sessionId: "s1",
      command: "resume_session",
      success: true,
      data: { sessionFile: "/saved", cancelled: true },
    };
    f.handlers.handleResponse!(response);
    expect(f.session().activityHistoryRequest?.requestId).toBe("old-read");
    f.handlers.handleResponse!({ ...response, data: { ...response.data, cancelled: false } });
    expect(f.session().activityHistoryRequest).toBeUndefined();
    expect(f.session().activityRange).toBeUndefined();
    f.workflow.dispose();
  });
  it.each(["before", "after", "none"])(
    "correlates handled input with extension activity %s acknowledgment",
    async (extension) => {
      const f = await openSessionWorkflow();
      const { store } = f;
      store.dispatch(sessionConnecting("s2"));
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
      f.workflow.dispose();
      f.retained.handleResponse!({ ...response, responseId: "input-2" });
      if (extension === "none")
        expect(store.getState().piRpc.sessions.s1.pendingInputId).toBe("input-2");
      expect(store.getState().piRpc.sessions.s2.isRunning).toBe(false);
    },
  );

  it.each(["started", "queued"])(
    "%s acceptance is not completion or queue arithmetic",
    async (disposition) => {
      const f = await openSessionWorkflow();
      const { store } = f;
      store.dispatch(promptSubmitted({ sessionId: "s1", requestId: "input" }));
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
      f.workflow.dispose();
    },
  );

  it("settled cancellation uses the existing abort projection once and flushes once", async () => {
    const f = await openSessionWorkflow();
    f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
    f.handlers.handleAgentStart!({ sessionId: "s1", eventType: "turn_start" });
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
      const f = await openSessionWorkflow();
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
      f.workflow.dispose();
    },
  );

  it("retains a stats-first sample through initial identity discovery and partial state refresh", async () => {
    const f = await openSessionWorkflow();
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
    f.workflow.dispose();
  });

  it("publishes matching saved usage, replaces malformed totals and rejects stale/disposed identities", async () => {
    const f = await openSessionWorkflow();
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
    f.workflow.dispose();
    retained({
      sessionId: "s1",
      command: "get_session_stats",
      success: true,
      data: { tokens: usage },
    });
    expect(values()).toHaveLength(disconnected);
  });

  it("routes measurement facts without phase/settlement effects and rejects foreign/disposed facts", async () => {
    const f = await openSessionWorkflow();
    const payload = {
      sessionId: "s1",
      eventType: "response_measurement",
      measurement: measurementFixture(),
    };
    f.handlers.handleProgress!(payload);
    f.handlers.handleProgress!({
      ...payload,
      measurement: measurementFixture({ sequence: 2 }),
    });
    const receivedAt = f.context.clock.now();
    expect(f.published).toHaveLength(0);
    await f.clock.advance(16);
    expect(f.published.map((e) => e.kind)).toEqual(["responseMeasurementReceived"]);
    expect(f.published[0].payload).toMatchObject({
      receivedAt,
      measurement: { sequence: 2 },
    });
    f.handlers.handleProgress!({ ...payload, sessionId: "foreign" });
    f.workflow.dispose();
    f.retained.handleProgress!(payload);
    expect(f.published).toHaveLength(1);
  });
  it("flushes ordered streams before finalization and settles once; foreign/late input publishes nothing", async () => {
    const f = await openSessionWorkflow();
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
    f.workflow.dispose();
    f.retained.handleResponse!({ sessionId: "s1", command: "get_state", data: {} });
    f.retained.handleDone!({ sessionId: "s1" });
    await f.clock.advance(60_000);
    expect(f.published).toEqual(before);
    expect(f.clock.jobs.size).toBe(0);
    expect(Object.keys(f.handlers)).toEqual([]);
    expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
  });

  it("keeps model-output-start liveness facts without publishing synthetic status activity", async () => {
    const f = await openSessionWorkflow();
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
    f.workflow.dispose();
  });

  it("distinguishes explicit timing waits from unknown pauses without changing run settlement", async () => {
    const f = await openSessionWorkflow();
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
    f.workflow.dispose();
  });

  it("coalesces tool previews and carries the result diff inline", async () => {
    const f = await openSessionWorkflow({}, 7);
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
    f.workflow.dispose();
  });

  it.each(["success", "failure"] as const)(
    "rejects late Git %s and cancels turn retry on disposal",
    async (outcome) => {
      const pending = deferred<string>();
      const f = await openSessionWorkflow({ startGitSync: () => pending.promise });
      f.handlers.handleStatus!({ sessionId: "s1", status: "connected" });
      f.handlers.handleDone!({ sessionId: "s1" });
      f.workflow.dispose();
      if (outcome === "success") pending.resolve("clean");
      else pending.reject(new Error("old"));
      await settleWorkflowEffects();
      await f.clock.advance(150);
      expect(f.effects.gitSucceeded).not.toHaveBeenCalled();
      expect(f.effects.gitFailed).not.toHaveBeenCalled();
      expect(f.effects.flushGitSync).toHaveBeenCalledTimes(1);
    },
  );
});
