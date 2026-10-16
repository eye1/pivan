import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";

const invokeMock = vi.fn(() => Promise.resolve(undefined));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

// Mock Tauri event API — other store modules import it at module load time.
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));

type ActionLogModule = typeof import("../store/middleware/actionLog");
type WorkspaceModule = typeof import("../features/workspace/state/workspaceSlice");

async function createTestStore() {
  const actionLog = (await import("../store/middleware/actionLog")) as ActionLogModule;
  const workspace = (await import("../features/workspace/state/workspaceSlice")) as WorkspaceModule;

  const store = configureStore({
    reducer: {
      workspace: workspace.workspaceSlice.reducer,
    },
    middleware: ((getDefaultMiddleware: any) =>
      getDefaultMiddleware().concat(actionLog.actionLogMiddleware as any)) as any,
  });

  store.dispatch(
    workspace.workspaceSlice.actions.workspaceLoaded({
      root: "/ws",
      epics: [],
      repos: [],
    }),
  );
  invokeMock.mockClear();

  return { store, actionLog, workspace };
}

function parseInvokeArgs(callIndex = 0) {
  const [command, args] = invokeMock.mock.calls[callIndex] as unknown as [
    string,
    { workspaceRoot: string; line: string; force: boolean },
  ];
  return { command, args };
}

function parseEntry(callIndex = 0) {
  const { args } = parseInvokeArgs(callIndex);
  return JSON.parse(args.line) as {
    type: string;
    payload: Record<string, unknown>;
    digest: Record<string, unknown>;
    duration_ms_since_prev: number;
  };
}

describe("actionLog middleware", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-23T12:00:00Z"));
    invokeMock.mockClear();
  });

  afterEach(() => {
    vi.clearAllTimers();
    invokeMock.mockReset();
    vi.useRealTimers();
    vi.resetModules();
  });

  it("is importable when DEV is true", async () => {
    const { actionLogMiddleware } =
      (await import("../store/middleware/actionLog")) as ActionLogModule;
    expect(actionLogMiddleware).toBeDefined();
    expect(typeof actionLogMiddleware).toBe("function");
  });

  it("registers payload serializers at module load and handles workspace actions", async () => {
    const { store } = await createTestStore();
    const result = store.dispatch({
      type: "workspace/summaryRefreshed",
      payload: { root: "/ws", epics: [], repos: [] },
    });
    expect(result).toBeDefined();
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(parseEntry().type).toBe("workspace/summaryRefreshed");
  });

  it("logs a null no-op refresh fulfillment without changing the workspace", async () => {
    const { store } = await createTestStore();
    const before = store.getState().workspace.summary;
    const action = { type: "workspace/refreshSummary/fulfilled", payload: null };
    expect(store.dispatch(action)).toBe(action);
    expect(store.getState().workspace.summary).toBe(before);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(parseEntry()).toMatchObject({
      type: action.type,
      payload: { root: "?", epicCount: 0, repoCount: 0 },
    });
  });

  it("coalesces piRpc/toolCallUpdate bursts into one summary entry", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "piRpc/toolCallUpdate",
      payload: { sessionId: "s1", id: "tool-1", name: "read", input: "ab" },
    });
    vi.advanceTimersByTime(100);
    store.dispatch({
      type: "piRpc/toolCallUpdate",
      payload: { sessionId: "s1", id: "tool-1", name: "read", input: "abcdef" },
    });

    expect(invokeMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(250);

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(parseEntry()).toMatchObject({
      type: "piRpc/toolCallUpdate",
      payload: {
        sessionId: "s1",
        id: "tool-1",
        name: "read",
        inputLenStart: 2,
        inputLenEnd: 6,
        updateCount: 2,
        windowMs: 100,
      },
    });
  });

  it("flushes a buffered toolCallUpdate before the matching toolUseStarted entry", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "piRpc/toolCallUpdate",
      payload: { sessionId: "s1", id: "tool-1", name: "write", input: "abc" },
    });

    expect(invokeMock).not.toHaveBeenCalled();

    store.dispatch({
      type: "piRpc/toolUseStarted",
      payload: { sessionId: "s1", id: "tool-1", name: "write", input: { path: "tmp/file.txt" } },
    });

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(parseEntry(0)).toMatchObject({
      type: "piRpc/toolCallUpdate",
      payload: {
        sessionId: "s1",
        id: "tool-1",
        name: "write",
        inputLenStart: 3,
        inputLenEnd: 3,
        updateCount: 1,
      },
    });
    expect(parseEntry(1)).toMatchObject({
      type: "piRpc/toolUseStarted",
      payload: {
        sessionId: "s1",
        id: "tool-1",
        name: "write",
        input: {
          path: "tmp/file.txt",
          commandLen: 0,
          contentLen: 0,
          editCount: 0,
        },
      },
    });
  });

  it("redacts known content-bearing payloads", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "tabs/tabContentSaved",
      payload: { tabId: "project:/secret.md", content: "SECRET full file content" },
    });

    expect(parseEntry()).toMatchObject({
      type: "tabs/tabContentSaved",
      payload: { tabId: "project:/secret.md", contentLen: 24 },
    });
    expect(JSON.stringify(parseEntry().payload)).not.toContain("SECRET");
  });

  it("summarizes unknown payloads instead of dumping raw content", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "unknown/contentAction",
      payload: { path: "/ws/secret.md", content: "SECRET full file content", nested: { value: 1 } },
    });

    expect(parseEntry()).toMatchObject({
      type: "unknown/contentAction",
      payload: {
        payloadType: "object",
        keys: ["path", "content", "nested"],
        keyCount: 3,
        sizeEstimate: expect.any(Number),
      },
    });
    expect(JSON.stringify(parseEntry().payload)).not.toContain("SECRET");
  });

  it("coalesces piRpc/thinkingReceived chunks and flushes them on thinkingEnded", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "piRpc/thinkingReceived",
      payload: { sessionId: "s1", delta: "Hmm" },
    });
    vi.advanceTimersByTime(75);
    store.dispatch({
      type: "piRpc/thinkingReceived",
      payload: { sessionId: "s1", delta: "..." },
    });

    expect(invokeMock).not.toHaveBeenCalled();

    store.dispatch({ type: "piRpc/thinkingEnded", payload: "s1" });

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(parseEntry(0)).toMatchObject({
      type: "piRpc/thinkingReceived",
      payload: {
        sessionId: "s1",
        deltaLenTotal: 6,
        chunkCount: 2,
        windowMs: 75,
      },
    });
    expect(parseEntry(1).type).toBe("piRpc/thinkingEnded");
  });

  it("flushes text chunks before any later action for the same session", async () => {
    const { store } = await createTestStore();

    store.dispatch({ type: "piRpc/textReceived", payload: { sessionId: "s1", delta: "hello" } });
    vi.advanceTimersByTime(50);
    store.dispatch({ type: "piRpc/textReceived", payload: { sessionId: "s1", delta: "!" } });
    store.dispatch({
      type: "piRpc/toolUseEnded",
      payload: { sessionId: "s1", toolUseId: "tool-1" },
    });

    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(parseEntry(0)).toMatchObject({
      type: "piRpc/textReceived",
      payload: { sessionId: "s1", deltaLenTotal: 6, chunkCount: 2, windowMs: 50 },
    });
    expect(parseEntry(1).type).toBe("piRpc/toolUseEnded");
  });

  it("summarizes repo status and tool result payloads without content", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "git/allReposGitStatusLoaded",
      payload: [
        { repoRoot: "/ws/repos/a", branch: "main", files: [{ path: "a.ts" }, { path: "b.ts" }] },
        { repoRoot: "/ws/repos/b" },
      ],
    });
    store.dispatch({
      type: "piRpc/toolUseEnded",
      payload: {
        sessionId: "s1",
        toolUseId: "tool-1",
        toolName: "edit",
        filePath: "secret.md",
        content: "SECRET tool output",
        isError: true,
        diffPayload: { before: "old secret", after: "new secret", hunks: [{ oldText: "old" }] },
      },
    });

    expect(parseEntry(0)).toMatchObject({
      type: "git/allReposGitStatusLoaded",
      payload: {
        repoCount: 2,
        repos: [
          { repoRoot: "/ws/repos/a", branch: "main", fileCount: 2 },
          { repoRoot: "/ws/repos/b", branch: "?", fileCount: 0 },
        ],
      },
    });
    expect(parseEntry(1)).toMatchObject({
      type: "piRpc/toolUseEnded",
      payload: {
        sessionId: "s1",
        toolUseId: "tool-1",
        toolName: "edit",
        filePath: "secret.md",
        isError: true,
        contentLen: 18,
        hasDiff: true,
        beforeLen: 10,
        afterLen: 10,
        hunkCount: 1,
      },
    });
    expect(JSON.stringify(parseEntry(1).payload)).not.toContain("SECRET");
  });

  it("summarizes tab arrays and content-bearing payloads", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "tabs/tabsRefreshedFromDisk",
      payload: [{ id: "project:/a.md", path: "/a.md", content: "secret", savedContent: "saved" }],
    });
    store.dispatch({
      type: "tabs/tabOpened",
      payload: { id: "project:/b.md", path: "/b.md", content: "open secret", savedContent: "open" },
    });
    store.dispatch({
      type: "tabs/tabContentLoaded",
      payload: { tabId: "project:/a.md", content: "fresh secret" },
    });
    store.dispatch({
      type: "tabs/tabEditorSnapshotCaptured",
      payload: { tabId: "project:/a.md", content: "draft secret", viewState: { scrollTop: 4 } },
    });
    store.dispatch({
      type: "git/gitDiffLoaded",
      payload: { path: "/a.md", original: "old secret", modified: "new secret" },
    });
    store.dispatch({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 7,
        checklistPath: "/ws/task/checklist.md",
        checklistContent: "checklist secret",
        tracePath: "/ws/task/trace.md",
        traceContent: "trace secret",
      },
    });

    expect(parseEntry(0)).toMatchObject({
      type: "tabs/tabsRefreshedFromDisk",
      payload: {
        tabCount: 1,
        tabs: [{ id: "project:/a.md", path: "/a.md", contentLen: 6, savedContentLen: 5 }],
      },
    });
    expect(parseEntry(1)).toMatchObject({
      type: "tabs/tabOpened",
      payload: { id: "project:/b.md", path: "/b.md", contentLen: 11, savedContentLen: 4 },
    });
    expect(parseEntry(2)).toMatchObject({
      type: "tabs/tabContentLoaded",
      payload: { tabId: "project:/a.md", contentLen: 12 },
    });
    expect(parseEntry(3)).toMatchObject({
      type: "tabs/tabEditorSnapshotCaptured",
      payload: { tabId: "project:/a.md", contentLen: 12, hasViewState: true },
    });
    expect(parseEntry(4)).toMatchObject({
      type: "git/gitDiffLoaded",
      payload: { path: "/a.md", originalLen: 10, modifiedLen: 10 },
    });
    expect(parseEntry(5)).toMatchObject({
      type: "sessions/cockpitContentLoaded",
      payload: {
        sessionId: 7,
        checklistPath: "/ws/task/checklist.md",
        checklistLen: 16,
        tracePath: "/ws/task/trace.md",
        traceLen: 12,
      },
    });
    expect(JSON.stringify(invokeMock.mock.calls)).not.toContain("secret");
  });

  it("summarizes tool inputs from alternate field names and edit shapes", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "piRpc/toolUseStarted",
      payload: {
        sessionId: "s1",
        id: "tool-1",
        name: "replace",
        input: {
          file_path: "/tmp/a.txt",
          command: "python x",
          content: "new body",
          old_text: "old",
        },
      },
    });
    store.dispatch({
      type: "piRpc/toolUseStarted",
      payload: {
        sessionId: "s1",
        id: "tool-2",
        name: "multiEdit",
        input: { path: "/tmp/b.txt", edits: [{ oldText: "a" }, { oldText: "b" }] },
      },
    });

    expect(parseEntry(0).payload.input).toEqual({
      path: "/tmp/a.txt",
      commandLen: 8,
      contentLen: 8,
      editCount: 1,
    });
    expect(parseEntry(1).payload.input).toEqual({
      path: "/tmp/b.txt",
      commandLen: 0,
      contentLen: 0,
      editCount: 2,
    });
  });

  it("summarizes workspace tree actions, unknown arrays, primitive payloads, and empty payloads", async () => {
    const { store } = await createTestStore();

    store.dispatch({
      type: "workspace/directoryLoaded",
      payload: { path: "/ws", entries: [{ name: "secret.md" }, { name: "plain.txt" }] },
    });
    store.dispatch({
      type: "workspace/refreshSummary/fulfilled",
      payload: { root: "/ws", epics: [{ id: "E1" }], repos: [{ name: "r" }] },
    });
    store.dispatch({ type: "unknown/array", payload: ["secret", "values"] });
    store.dispatch({ type: "unknown/string", payload: "secret text" });
    store.dispatch({ type: "unknown/null", payload: null });
    store.dispatch({ type: "unknown/undefined" });

    expect(parseEntry(0).payload).toEqual({ path: "/ws", entryCount: 2 });
    expect(parseEntry(1).payload).toEqual({ root: "/ws", epicCount: 1, repoCount: 1 });
    expect(parseEntry(2).payload).toMatchObject({
      payloadType: "array",
      itemCount: 2,
      sizeEstimate: expect.any(Number),
    });
    expect(parseEntry(3).payload).toEqual({ payloadType: "string", sizeEstimate: 11 });
    expect(parseEntry(4).payload).toEqual({});
    expect(parseEntry(5).payload).toEqual({});
  });

  it("skips noisy actions before serialization", async () => {
    const { store } = await createTestStore();

    store.dispatch({ type: "tabs/tabContentDirtied", payload: { tabId: "project:/a.md" } });
    store.dispatch({ type: "harness/process/pending", payload: { arg: "s1" } });
    store.dispatch({ type: "harness/refreshTouchedFiles", payload: ["a.md"] });

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("does not write before workspace root is known", async () => {
    const actionLog = (await import("../store/middleware/actionLog")) as ActionLogModule;
    const store = configureStore({
      reducer: { workspace: (state = {}) => state },
      middleware: ((getDefaultMiddleware: any) =>
        getDefaultMiddleware().concat(actionLog.actionLogMiddleware as any)) as any,
    });

    store.dispatch({ type: "unknown/beforeWorkspace", payload: { path: "/secret" } });

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("passes the workspace root and force-on flag to append_state_log_line", async () => {
    globalThis.localStorage.setItem("pivan.state-log", "force-on");
    const { store } = await createTestStore();

    store.dispatch({ type: "unknown/simple", payload: { ok: true } });

    expect(parseInvokeArgs()).toMatchObject({
      command: "append_state_log_line",
      args: { workspaceRoot: "/ws", force: true },
    });
    globalThis.localStorage.removeItem("pivan.state-log");
  });

  it("contains a known serializer failure after dispatch and keeps subsequent logging usable", async () => {
    const { store, actionLog } = await createTestStore();
    const digest = vi.fn(() => ({ workspaceReady: true }));
    actionLog.registerSliceLogDigest("workspace", digest);
    // The workspace-only reducer accepts this action, but its known serializer throws.
    const malformed = { type: "tabs/tabContentSaved", payload: null };

    expect(store.dispatch(malformed)).toBe(malformed);
    expect(digest).toHaveBeenCalledTimes(1);
    expect(invokeMock).not.toHaveBeenCalled();

    const valid = { type: "tabs/tabContentSaved", payload: { tabId: "t", content: "secret" } };
    expect(store.dispatch(valid)).toBe(valid);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(parseEntry()).toMatchObject({
      type: valid.type,
      payload: { tabId: "t", contentLen: 6 },
      digest: { workspaceReady: true },
      duration_ms_since_prev: expect.any(Number),
    });
    const { args } = parseInvokeArgs();
    expect(JSON.parse(args.line)).toMatchObject({
      ts: expect.stringMatching(/^2026-05-23T.*[+-]\d{2}:\d{2}$/),
      appSessionId: expect.any(String),
    });
  });

  it("swallows append failures and digest failures", async () => {
    invokeMock.mockRejectedValueOnce(new Error("disk full"));
    const { store, actionLog } = await createTestStore();
    actionLog.registerSliceLogDigest("workspace", () => {
      throw new Error("digest failed");
    });

    expect(() => store.dispatch({ type: "unknown/simple", payload: { ok: true } })).not.toThrow();
  });
});

describe("registerSliceLogDigest", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.resetModules();
  });

  it("is importable and callable", async () => {
    const { registerSliceLogDigest } =
      (await import("../store/middleware/actionLog")) as ActionLogModule;
    expect(typeof registerSliceLogDigest).toBe("function");
  });

  it("registers digest without throwing", async () => {
    const { registerSliceLogDigest } =
      (await import("../store/middleware/actionLog")) as ActionLogModule;
    expect(() =>
      registerSliceLogDigest("test", (state: unknown) => ({
        count: (state as { count: number }).count,
      })),
    ).not.toThrow();
  });
});
