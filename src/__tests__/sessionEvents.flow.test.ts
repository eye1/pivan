import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createSessionEventMemory,
  createSessionEventWorkflow,
  type SessionEffects,
  type SessionEventSource,
} from "../features/session-events/application";
import { createStartGitSync } from "../features/session-events/application/startGitSync";
import { createSessionFacts } from "../features/session-events/events/factsAdapter";
import { selectWorkspaceAutoSyncRequest } from "../store/selectors/uiPrefsSelectors";
import {
  activityLoaded,
  sessionConnecting,
} from "../features/session-interaction/state/piRpcSlice";
import { gitSyncDiagnosticSet } from "../features/git/state/gitSlice";
import { createTestStore } from "./factories/store";
import { resolveAutoSyncFixture } from "./factories/workspaceAutoSync";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/workspace";

const sessionId = "session-a";
const origin = { sessionId };
type Handlers = { [K in keyof SessionEventSource]: Parameters<SessionEventSource[K]>[0] };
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
  resolveAutoSyncFixture(store.dispatch);
  const handlers: Partial<Handlers> = {};
  const listen =
    <K extends keyof Handlers>(key: K) =>
    async (handler: Handlers[K]) => {
      handlers[key] = handler;
      return () => {};
    };
  const source: SessionEventSource = {
    handlePublicationAvailable: listen("handlePublicationAvailable"),
    handleStatus: listen("handleStatus"),
    handleText: listen("handleText"),
    handleThinking: listen("handleThinking"),
    handleThinkingEnd: listen("handleThinkingEnd"),
    handleMessageEnd: listen("handleMessageEnd"),
    handleToolUse: listen("handleToolUse"),
    handleToolResult: listen("handleToolResult"),
    handleQuestion: listen("handleQuestion"),
    handleDone: listen("handleDone"),
    handleAgentStart: listen("handleAgentStart"),
    handleAgentEnd: listen("handleAgentEnd"),
    handleToolOutputUpdate: listen("handleToolOutputUpdate"),
    handleQueueUpdate: listen("handleQueueUpdate"),
    handleProgress: listen("handleProgress"),
    handleCompactionStart: listen("handleCompactionStart"),
    handleCompactionEnd: listen("handleCompactionEnd"),
    handleResponse: listen("handleResponse"),
    handleError: listen("handleError"),
    handleToolCallUpdate: listen("handleToolCallUpdate"),
    handleWorkspaceCommands: listen("handleWorkspaceCommands"),
  };
  const ports: Parameters<typeof createStartGitSync>[0] = {
    readRequest: () => selectWorkspaceAutoSyncRequest(store.getState()),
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
  return { store, handlers, effects, ports, dispose: workflow.dispose, session, intent, present };
}

it.each(["sessionUserMessageCount", "sessionCompactionCount"] as const)(
  "publishes saved %s only for the confirmed session identity",
  async (kind) => {
    const { handlers: h, session, present, effects, dispose } = await open();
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
    stats(99, next);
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
    resolveAutoSyncFixture(store.dispatch, "/another");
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
  const { handlers: h, session, intent, dispose, effects, present } = await open();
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
  h.handleResponse!({ ...origin, ...snapshot });
  h.handleProgress!({ ...origin, ...thinking });
  expect(present).toHaveBeenCalledTimes(count);
  expect(effects.refreshSnapshot).toHaveBeenCalledExactlyOnceWith(sessionId);
  expect(intent()).toEqual(before);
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
