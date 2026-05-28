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
type WorkspaceModule = typeof import("../store/slices/workspaceSlice");

async function createTestStore() {
  const actionLog = (await import("../store/middleware/actionLog")) as ActionLogModule;
  const workspace = (await import("../store/slices/workspaceSlice")) as WorkspaceModule;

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

function parseEntry(callIndex = 0) {
  const [, args] = invokeMock.mock.calls[callIndex] as unknown as [
    string,
    { workspaceRoot: string; line: string },
  ];
  return JSON.parse(args.line) as {
    type: string;
    payload: Record<string, unknown>;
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
