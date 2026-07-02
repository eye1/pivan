import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  sessionConnected,
  sessionDisconnected,
  sessionError,
  textReceived,
  thinkingReceived,
  thinkingEnded,
  compactionStarted,
  compactionEnded,
  turnIdle,
  turnRunning,
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
} from "../store/slices/piRpcSlice";
import {
  agentBusy,
  agentIdle,
  fileEditing,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { notificationPush } from "../store/slices/uiPrefsSlice";
import { usePiRpcEvents, type PiRpcEventSetters } from "../hooks/usePiRpcEvents";
import { PI_RPC_IDLE_SETTLE_GRACE_MS } from "../hooks/piRpcEventRouting";
import { diffPayloadIdentity } from "../lib/diffRecords";

const { handlers, unlisten, mockProcessPiRpcFileEdited, mockFlushPendingGitSync, mockSyncOnStart } =
  vi.hoisted(() => ({
    handlers: {} as Record<string, ((payload: any) => void) | undefined>,
    unlisten: vi.fn(),
    mockSyncOnStart: vi.fn(() => Promise.resolve("Workspace already up to date.")),
    mockFlushPendingGitSync: vi.fn((payload) => ({
      type: "git/flushPendingGitSync",
      payload,
    })),
    mockProcessPiRpcFileEdited: vi.fn((payload) => ({
      type: "harness/processPiRpcFileEdited",
      payload,
    })),
  }));

vi.mock("../services/piRpcEvents", () => {
  const subscribe = (name: string) =>
    vi.fn(async (cb: (payload: any) => void) => {
      handlers[name] = cb;
      return unlisten;
    });

  return {
    onPiRpcStatus: subscribe("status"),
    onPiRpcText: subscribe("text"),
    onPiRpcThinking: subscribe("thinking"),
    onPiRpcThinkingEnd: subscribe("thinkingEnd"),
    onPiRpcMessageEnd: subscribe("messageEnd"),
    onPiRpcToolUse: subscribe("toolUse"),
    onPiRpcToolResult: subscribe("toolResult"),
    onPiRpcFileEditing: subscribe("fileEditing"),
    onPiRpcFileEdited: subscribe("fileEdited"),
    onPiRpcQuestion: subscribe("question"),
    onPiRpcDone: subscribe("done"),
    onPiRpcCompactionStart: subscribe("compactionStart"),
    onPiRpcCompactionEnd: subscribe("compactionEnd"),
    onPiRpcResponse: subscribe("response"),
    onPiRpcError: subscribe("error"),
    onPiRpcToolCallUpdate: subscribe("toolCallUpdate"),
    onPiRpcWorkspaceCommands: subscribe("workspaceCommands"),
  };
});

vi.mock("../services/piRpcRefresh", () => ({
  refreshPiRpcCommands: vi.fn(),
  refreshPiRpcSessionSnapshot: vi.fn(),
  refreshPiRpcSettings: vi.fn(),
  refreshPiRpcStats: vi.fn(),
}));

vi.mock("../store/thunks/harnessThunks", () => ({
  processPiRpcFileEdited: (payload: unknown) => mockProcessPiRpcFileEdited(payload),
}));

vi.mock("../store/thunks/gitThunks", () => ({
  flushPendingGitSync: (payload: unknown) => mockFlushPendingGitSync(payload),
  loadAllGitStatus: (payload: unknown) => ({ type: "git/loadAllStatus", payload }),
}));

vi.mock("../services/git", () => ({
  syncWorkspaceOnPiStart: () => mockSyncOnStart(),
}));

import {
  refreshPiRpcCommands,
  refreshPiRpcSessionSnapshot,
  refreshPiRpcSettings,
  refreshPiRpcStats,
} from "../services/piRpcRefresh";

function makeSetters(): PiRpcEventSetters {
  return {
    setCurrentModel: vi.fn(),
    setContextPct: vi.fn(),
    setSessionCost: vi.fn(),
    setTurnCount: vi.fn(),
    setAvailableModels: vi.fn(),
    setAllCommands: vi.fn(),
    setResumeSessions: vi.fn(),
    setInputText: vi.fn(),
    setSettingsData: vi.fn(),
    setTreeEntries: vi.fn(),
    setIsCompacting: vi.fn(),
    setCompactionLabel: vi.fn(),
    inputRef: { current: { focus: vi.fn() } as unknown as HTMLTextAreaElement },
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

const pendingPromptRef = { current: null as string | null };

describe("usePiRpcEvents", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "1");
    pendingPromptRef.current = null;
    vi.clearAllMocks();
    Object.keys(handlers).forEach((key) => delete handlers[key]);
    mockSyncOnStart.mockResolvedValue("Workspace already up to date.");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("subscribes, seeds builtins, and refreshes initial pi-rpc state", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    const setAllCommandsMock = setters.setAllCommands as unknown as Mock;
    expect(setAllCommandsMock).toHaveBeenCalled();
    const initialCommands =
      setAllCommandsMock.mock.calls[setAllCommandsMock.mock.calls.length - 1]?.[0] ?? [];
    expect(initialCommands.map((c: { name: string }) => c.name)).toContain("compact");
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
    expect(refreshPiRpcCommands).toHaveBeenCalledWith("sid-1");
    expect(refreshPiRpcSettings).toHaveBeenCalledWith("sid-1");

    act(() => {
      handlers.response?.({
        sessionId: "sid-1",
        command: "get_commands",
        data: { commands: [{ name: "browse", description: "Browse", source: "rpc" }] },
      });
      handlers.workspaceCommands?.({
        sessionId: "sid-1",
        commands: [{ name: "rh-task", description: "Task", source: "agent-command" }],
      });
    });
    await flush();

    const mergedCommands =
      setAllCommandsMock.mock.calls[setAllCommandsMock.mock.calls.length - 1]?.[0] ?? [];
    expect(mergedCommands.map((c: { name: string }) => c.name)).toEqual(
      expect.arrayContaining(["browse", "compact", "rh-task"]),
    );
  });

  it("dispatches session, streaming, tool, file, question, done, and error events", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    pendingPromptRef.current = "hello prompt";
    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "connected" });
      handlers.text?.({ sessionId: "sid-1", delta: "hello" });
      handlers.thinking?.({ sessionId: "sid-1", delta: "hmm" });
      handlers.thinkingEnd?.({ sessionId: "sid-1" });
      handlers.messageEnd?.({ sessionId: "sid-1" });
      handlers.toolUse?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "write",
        input: { path: "src/a.ts" },
      });
      handlers.toolCallUpdate?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "write",
        input: "partial",
      });
      handlers.toolResult?.({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
      });
      handlers.fileEditing?.({ sessionId: "sid-1", cockpitSessionId: 3, filePath: "src/a.ts" });
      handlers.fileEdited?.({
        sessionId: "sid-1",
        cockpitSessionId: 3,
        filePath: "src/a.ts",
        diffPayload: { before: "a", after: "b" },
      });
      handlers.question?.({
        sessionId: "sid-1",
        id: "q-1",
        method: "select",
        title: "Pick",
        options: ["a"],
        message: "m",
      });
      handlers.done?.({ sessionId: "sid-1" });
      handlers.error?.({ sessionId: "sid-1", message: "boom" });
      handlers.status?.({ sessionId: "sid-1", status: "disconnected" });
    });

    await flush();

    expect(mockSyncOnStart).toHaveBeenCalledTimes(1);
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(3);
    expect(mockFlushPendingGitSync).toHaveBeenCalledWith({ sessionId: "sid-1" });
    expect(dispatch).toHaveBeenCalledWith(sessionConnected("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(
      agentBusy({ sessionId: 3, now: expect.any(Number), note: "hello prompt" }),
    );
    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "hello" }));
    expect(dispatch).toHaveBeenCalledWith(thinkingReceived({ sessionId: "sid-1", delta: "hmm" }));
    expect(dispatch).toHaveBeenCalledWith(thinkingEnded("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(
      toolUseStarted({
        sessionId: "sid-1",
        id: "tool-1",
        name: "write",
        input: { path: "src/a.ts" },
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      toolCallUpdate({ sessionId: "sid-1", id: "tool-1", name: "write", input: "partial" }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "write",
        filePath: "src/a.ts",
        diffRecordId: undefined,
        diffPayload: undefined,
      }),
    );
    expect(dispatch).toHaveBeenCalledWith(fileEditing({ sessionId: 3, path: "src/a.ts" }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/processPiRpcFileEdited",
      payload: {
        sessionId: 3,
        filePath: "src/a.ts",
        diffPayload: { before: "a", after: "b" },
        rpcSessionId: "sid-1",
        toolCallId: undefined,
        toolName: undefined,
      },
    });
    expect(dispatch).toHaveBeenCalledWith(
      questionReceived({
        sessionId: "sid-1",
        id: "q-1",
        method: "select",
        title: "Pick",
        options: ["a"],
        message: "m",
      }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(dispatch).toHaveBeenCalledWith(sessionError({ sessionId: "sid-1", message: "boom" }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/flushPendingGitSync",
      payload: { sessionId: "sid-1" },
    });
    expect(dispatch).toHaveBeenCalledWith(sessionDisconnected("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(harnessSessionEnded({ sessionId: 3 }));
    expect(dispatch).toHaveBeenCalledWith(cockpitSessionRemoved(3));
    expect(dispatch).toHaveBeenCalledWith(diffRecordsClearedForSession(3));
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
    expect(refreshPiRpcStats).toHaveBeenCalled();
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
  });

  it("keeps a running turn visually running until the idle grace elapses", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "hello" });
      handlers.done?.({ sessionId: "sid-1" });
    });

    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "hello" }));
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));

    act(() => {
      vi.advanceTimersByTime(PI_RPC_IDLE_SETTLE_GRACE_MS - 1);
    });
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));

    act(() => {
      vi.advanceTimersByTime(1);
    });

    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
  });

  it("cancels a pending idle settle when streaming activity resumes", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "first" });
      handlers.done?.({ sessionId: "sid-1" });
      vi.advanceTimersByTime(1_000);
      handlers.thinking?.({ sessionId: "sid-1", delta: "resumed" });
      vi.advanceTimersByTime(PI_RPC_IDLE_SETTLE_GRACE_MS);
    });

    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "first" }));
    expect(dispatch).toHaveBeenCalledWith(
      thinkingReceived({ sessionId: "sid-1", delta: "resumed" }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("settles a stuck running turn after final message_end when done and idle are missing", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "final answer" });
      handlers.messageEnd?.({ sessionId: "sid-1" });
    });

    expect(dispatch).toHaveBeenCalledWith(turnRunning("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));

    act(() => {
      vi.advanceTimersByTime(PI_RPC_IDLE_SETTLE_GRACE_MS);
    });

    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/flushPendingGitSync",
      payload: { sessionId: "sid-1" },
    });
    expect(refreshPiRpcSessionSnapshot).toHaveBeenCalledWith("sid-1");
  });

  it("cancels the message_end fallback when Pi activity resumes", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "first" });
      handlers.messageEnd?.({ sessionId: "sid-1" });
      vi.advanceTimersByTime(1_000);
      handlers.thinking?.({ sessionId: "sid-1", delta: "resumed" });
      vi.advanceTimersByTime(PI_RPC_IDLE_SETTLE_GRACE_MS);
    });

    expect(dispatch).toHaveBeenCalledWith(textReceived({ sessionId: "sid-1", delta: "first" }));
    expect(dispatch).toHaveBeenCalledWith(
      thinkingReceived({ sessionId: "sid-1", delta: "resumed" }),
    );
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("applies idle status immediately when no active turn is settling", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "idle" });
    });

    expect(dispatch).toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("lets disconnect bypass and clear a pending idle settle", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.text?.({ sessionId: "sid-1", delta: "hello" });
      handlers.done?.({ sessionId: "sid-1" });
      handlers.status?.({ sessionId: "sid-1", status: "disconnected" });
      vi.advanceTimersByTime(PI_RPC_IDLE_SETTLE_GRACE_MS);
    });

    expect(dispatch).toHaveBeenCalledWith(sessionDisconnected("sid-1"));
    expect(dispatch).toHaveBeenCalledWith(harnessSessionEnded({ sessionId: 3 }));
    expect(dispatch).not.toHaveBeenCalledWith(turnIdle("sid-1"));
    expect(dispatch).not.toHaveBeenCalledWith(agentIdle({ sessionId: 3, now: expect.any(Number) }));
  });

  it("suppresses transient context overflow errors while compaction recovers", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.error?.({
        sessionId: "sid-1",
        message: "Codex error: context_length_exceeded",
        isContextOverflow: true,
      });
      handlers.compactionStart?.({ sessionId: "sid-1", reason: "overflow" });
      handlers.compactionEnd?.({ sessionId: "sid-1", reason: "overflow", willRetry: true });
    });

    expect(dispatch).not.toHaveBeenCalledWith(
      sessionError({ sessionId: "sid-1", message: "Codex error: context_length_exceeded" }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      compactionStarted({ sessionId: "sid-1", reason: "overflow" }),
    );
    expect(dispatch).toHaveBeenCalledWith(
      compactionEnded({
        sessionId: "sid-1",
        reason: "overflow",
        aborted: undefined,
        willRetry: true,
        errorMessage: undefined,
      }),
    );
    expect(setters.setCompactionLabel).toHaveBeenCalledWith(
      "Context overflow detected, Auto-compacting...",
    );
    expect(setters.setIsCompacting).toHaveBeenCalledWith(true);
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
  });

  it("surfaces terminal compaction failures as session errors", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 3, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.compactionStart?.({ sessionId: "sid-1", reason: "overflow" });
      handlers.compactionEnd?.({
        sessionId: "sid-1",
        reason: "overflow",
        willRetry: false,
        errorMessage: "Context overflow recovery failed",
      });
    });

    expect(dispatch).toHaveBeenCalledWith(
      compactionEnded({
        sessionId: "sid-1",
        reason: "overflow",
        aborted: undefined,
        willRetry: false,
        errorMessage: "Context overflow recovery failed",
      }),
    );
    expect(setters.setIsCompacting).toHaveBeenCalledWith(false);
    expect(setters.setCompactionLabel).toHaveBeenCalledWith(null);
  });

  it("retries Pi turn-done git sync after watcher debounce can mark edited harness files", async () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.done?.({ sessionId: "sid-1" });
    });

    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith({
      type: "git/flushPendingGitSync",
      payload: { sessionId: "sid-1" },
    });

    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(1);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(mockFlushPendingGitSync).toHaveBeenCalledTimes(2);
  });

  it("does not run native Pi git sync by default in dev builds", async () => {
    vi.stubEnv("VITE_REPOHUB_DEV_NATIVE_GIT_SYNC", "");
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "connected" });
      handlers.done?.({ sessionId: "sid-1" });
      handlers.status?.({ sessionId: "sid-1", status: "disconnected" });
      vi.advanceTimersByTime(200);
    });
    await flush();

    expect(mockSyncOnStart).not.toHaveBeenCalled();
    expect(mockFlushPendingGitSync).not.toHaveBeenCalled();
  });

  it("routes tool-result diffs into the hook-owned cockpit session", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 7, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.toolUse?.({
        sessionId: "sid-1",
        id: "tool-1",
        name: "edit",
        input: { path: "src/a.ts" },
      });
      handlers.toolResult?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        diffPayload: { before: "const value = 8;", after: "const value = 9;" },
      });
    });
    await flush();

    expect(dispatch).toHaveBeenCalledWith(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "src/a.ts",
        diffRecordId: `pi:7:tool-1:src/a.ts:${diffPayloadIdentity({ before: "const value = 8;", after: "const value = 9;" })}`,
        diffPayload: undefined,
      }),
    );
    expect(dispatch).toHaveBeenCalledWith({
      type: "harness/processPiRpcFileEdited",
      payload: {
        sessionId: 7,
        filePath: "src/a.ts",
        diffPayload: { before: "const value = 8;", after: "const value = 9;" },
        rpcSessionId: "sid-1",
        toolCallId: "tool-1",
        toolName: "edit",
      },
    });
  });

  it("ignores cockpit diff payloads not owned by the hook session", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() => usePiRpcEvents("sid-1", 7, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.fileEdited?.({
        sessionId: "sid-1",
        cockpitSessionId: 999,
        filePath: "src/a.ts",
        diffPayload: { before: "a", after: "b" },
        toolUseId: "tool-1",
        name: "edit",
      });
    });
    await flush();

    expect(mockProcessPiRpcFileEdited).not.toHaveBeenCalled();
  });

  it("deduplicates file-edited and tool-result diffs for the same canonical path", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    renderHook(() =>
      usePiRpcEvents("sid-1", 7, pendingPromptRef, dispatch as never, setters, "/ws"),
    );
    await flush();

    act(() => {
      handlers.toolUse?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        id: "tool-1",
        name: "edit",
        input: { path: "src/a.ts" },
      });
      handlers.fileEdited?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "tool-1",
        name: "edit",
        filePath: "/ws/src/a.ts",
        diffPayload: { before: "a", after: "b" },
      });
      handlers.toolResult?.({
        sessionId: "sid-1",
        cockpitSessionId: 7,
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        diffPayload: { before: "a", after: "b" },
      });
    });
    await flush();

    expect(mockProcessPiRpcFileEdited).toHaveBeenCalledTimes(1);
    expect(mockProcessPiRpcFileEdited).toHaveBeenCalledWith({
      sessionId: 7,
      filePath: "/ws/src/a.ts",
      diffPayload: { before: "a", after: "b" },
      rpcSessionId: "sid-1",
      toolCallId: "tool-1",
      toolName: "edit",
    });
    expect(dispatch).toHaveBeenCalledWith(
      toolUseEnded({
        sessionId: "sid-1",
        toolUseId: "tool-1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "src/a.ts",
        diffRecordId: `pi:7:tool-1:/ws/src/a.ts:${diffPayloadIdentity({ before: "a", after: "b" })}`,
        diffPayload: undefined,
      }),
    );
  });

  it("surfaces native Pi git sync failures as persistent notifications", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();
    mockSyncOnStart.mockRejectedValue(new Error("fetch failed"));

    renderHook(() => usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters));
    await flush();

    act(() => {
      handlers.status?.({ sessionId: "sid-1", status: "connected" });
    });
    await flush();

    expect(dispatch).toHaveBeenCalledWith(
      notificationPush({
        id: expect.stringMatching(/^pi-git-sync:sid-1:/),
        type: "error",
        message: "Pi git sync failed: fetch failed",
      }),
    );
  });

  it("cleans up registered listeners on unmount", async () => {
    const dispatch = vi.fn();
    const setters = makeSetters();

    const { unmount } = renderHook(() =>
      usePiRpcEvents("sid-1", null, pendingPromptRef, dispatch as never, setters),
    );
    await flush();
    unmount();

    expect(unlisten).toHaveBeenCalled();
  });
});
