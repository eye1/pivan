import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  onPiRpcStatus,
  onPiRpcText,
  onPiRpcThinking,
  onPiRpcThinkingEnd,
  onPiRpcMessageEnd,
  onPiRpcToolUse,
  onPiRpcToolResult,
  onPiRpcFileEditing,
  onPiRpcFileEdited,
  onPiRpcToolCallUpdate,
  onPiRpcQuestion,
  onPiRpcDone,
  onPiRpcAgentStart,
  onPiRpcAgentEnd,
  onPiRpcToolOutputUpdate,
  onPiRpcQueueUpdate,
  onPiRpcProgress,
  onPiRpcCompactionStart,
  onPiRpcCompactionEnd,
  onPiRpcResponse,
  onPiRpcError,
  onPiRpcWorkspaceCommands,
} from "../services/piRpcEvents";

const { mockListen } = vi.hoisted(() => ({
  mockListen: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

describe("piRpcEvents service wrappers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["status", onPiRpcStatus, "pi-rpc:status", { sessionId: "s1", status: "busy" }],
    ["text", onPiRpcText, "pi-rpc:text", { sessionId: "s1", delta: "hello" }],
    ["thinking", onPiRpcThinking, "pi-rpc:thinking", { sessionId: "s1", delta: "hmm" }],
    ["thinking-end", onPiRpcThinkingEnd, "pi-rpc:thinking-end", { sessionId: "s1" }],
    ["message-end", onPiRpcMessageEnd, "pi-rpc:message-end", { sessionId: "s1" }],
    ["tool-use", onPiRpcToolUse, "pi-rpc:tool-use", { sessionId: "s1", id: "tool-1" }],
    [
      "tool-result",
      onPiRpcToolResult,
      "pi-rpc:tool-result",
      { sessionId: "s1", toolUseId: "tool-1", content: "ok", isError: false },
    ],
    [
      "file-editing",
      onPiRpcFileEditing,
      "pi-rpc:file-editing",
      { sessionId: "s1", filePath: "src/a.ts" },
    ],
    [
      "file-edited",
      onPiRpcFileEdited,
      "pi-rpc:file-edited",
      { sessionId: "s1", filePath: "src/a.ts", diffPayload: { before: "a", after: "b" } },
    ],
    [
      "toolcall-update",
      onPiRpcToolCallUpdate,
      "pi-rpc:toolcall-update",
      { sessionId: "s1", id: "tool-1", name: "bash", input: "{}" },
    ],
    ["question", onPiRpcQuestion, "pi-rpc:question", { sessionId: "s1", id: "q-1" }],
    ["done", onPiRpcDone, "pi-rpc:done", { sessionId: "s1" }],
    ["agent-start", onPiRpcAgentStart, "pi-rpc:agent-start", { sessionId: "s1" }],
    ["agent-end", onPiRpcAgentEnd, "pi-rpc:agent-end", { sessionId: "s1", willRetry: false }],
    [
      "tool-output-update",
      onPiRpcToolOutputUpdate,
      "pi-rpc:tool-output-update",
      { sessionId: "s1", toolUseId: "tool-1", partialResult: "hi" },
    ],
    [
      "queue-update",
      onPiRpcQueueUpdate,
      "pi-rpc:queue-update",
      { sessionId: "s1", steeringCount: 1, followUpCount: 2 },
    ],
    ["progress", onPiRpcProgress, "pi-rpc:progress", { sessionId: "s1", message: "retry" }],
    [
      "compaction-start",
      onPiRpcCompactionStart,
      "pi-rpc:compaction-start",
      { sessionId: "s1", reason: "overflow" },
    ],
    [
      "compaction-end",
      onPiRpcCompactionEnd,
      "pi-rpc:compaction-end",
      { sessionId: "s1", reason: "overflow", willRetry: true },
    ],
    [
      "response",
      onPiRpcResponse,
      "pi-rpc:response",
      { sessionId: "s1", command: "get_state", data: {} },
    ],
    ["error", onPiRpcError, "pi-rpc:error", { sessionId: "s1", message: "boom" }],
    [
      "workspace-commands",
      onPiRpcWorkspaceCommands,
      "pi-rpc:workspace-commands",
      { sessionId: "s1", commands: [] },
    ],
  ])(
    "subscribes to %s events and forwards matching payloads",
    async (_label, subscribe, eventName, payload) => {
      const handler = vi.fn();
      const unlisten = vi.fn();
      const callbackRef: { current?: (event: { payload: unknown }) => void } = {};
      mockListen.mockImplementationOnce(
        (_: string, registered: (event: { payload: unknown }) => void) => {
          callbackRef.current = registered;
          return Promise.resolve(unlisten);
        },
      );

      const result = await subscribe(handler as never, "s1");
      expect(callbackRef.current).toBeDefined();
      callbackRef.current!({ payload });

      expect(typeof result).toBe("function");
      expect(mockListen).toHaveBeenCalledTimes(1);
      expect(mockListen.mock.calls[0]?.[0]).toBe(eventName);
      expect(handler).toHaveBeenCalledWith(payload);

      result();
      expect(unlisten).toHaveBeenCalledTimes(1);
    },
  );

  it("releases failed subscription handlers and permits a fresh explicit subscription", async () => {
    const error = new Error("synthetic listener setup failure");
    const callbacks: Array<(event: { payload: { sessionId: string; delta: string } }) => void> = [];
    mockListen.mockImplementationOnce((_: string, callback: (typeof callbacks)[number]) => {
      callbacks.push(callback);
      return Promise.reject(error);
    });
    const handlers = [vi.fn(), vi.fn(), vi.fn()];
    const results = await Promise.allSettled(
      handlers.map((handler, i) => onPiRpcText(handler, `failed-${i}`)),
    );
    expect(mockListen).toHaveBeenCalledTimes(1);
    results.forEach((result) => expect(result).toEqual({ status: "rejected", reason: error }));
    handlers.forEach((handler, i) => {
      callbacks[0]({ payload: { sessionId: `failed-${i}`, delta: "late abandoned payload" } });
      expect(handler).not.toHaveBeenCalled();
    });

    const unlisten = vi.fn();
    mockListen.mockImplementationOnce((_: string, callback: (typeof callbacks)[number]) => {
      callbacks.push(callback);
      return Promise.resolve(unlisten);
    });
    const fresh = vi.fn();
    const dispose = await onPiRpcText(fresh, "fresh");
    expect(mockListen).toHaveBeenCalledTimes(2);
    expect(unlisten).not.toHaveBeenCalled();
    callbacks[0]({ payload: { sessionId: "fresh", delta: "stale listener" } });
    expect(fresh).not.toHaveBeenCalled();
    callbacks[1]({ payload: { sessionId: "fresh", delta: "new listener" } });
    expect(fresh).toHaveBeenCalledExactlyOnceWith({ sessionId: "fresh", delta: "new listener" });
    dispose();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });

  it("does not accumulate session handlers across repeated explicit failed setups", async () => {
    const error = new Error("synthetic repeated setup failure");
    const callbacks: Array<(event: { payload: { sessionId: string; delta: string } }) => void> = [];
    mockListen.mockImplementation((_: string, callback: (typeof callbacks)[number]) => {
      callbacks.push(callback);
      return Promise.reject(error);
    });
    const handler = vi.fn();
    for (let i = 0; i < 32; i++) {
      await expect(onPiRpcThinking(handler, "closed")).rejects.toBe(error);
    }
    expect(mockListen).toHaveBeenCalledTimes(32);
    callbacks.forEach((callback) => {
      callback({ payload: { sessionId: "closed", delta: "not a live session" } });
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it("uses one Tauri listener per event and routes handlers by session id", async () => {
    const unlisten = vi.fn();
    const callbackRef: {
      current?: (event: { payload: { sessionId: string; delta: string } }) => void;
    } = {};
    mockListen.mockImplementationOnce(
      (
        _: string,
        registered: (event: { payload: { sessionId: string; delta: string } }) => void,
      ) => {
        callbackRef.current = registered;
        return Promise.resolve(unlisten);
      },
    );

    const handlerOne = vi.fn();
    const handlerTwo = vi.fn();
    const unsubscribeOne = await onPiRpcText(handlerOne, "sid-1");
    const unsubscribeTwo = await onPiRpcText(handlerTwo, "sid-2");

    expect(mockListen).toHaveBeenCalledTimes(1);

    expect(callbackRef.current).toBeDefined();
    callbackRef.current!({ payload: { sessionId: "sid-1", delta: "one" } });
    callbackRef.current!({ payload: { sessionId: "sid-2", delta: "two" } });
    callbackRef.current!({ payload: { sessionId: "sid-3", delta: "ignored" } });

    expect(handlerOne).toHaveBeenCalledTimes(1);
    expect(handlerOne).toHaveBeenCalledWith({ sessionId: "sid-1", delta: "one" });
    expect(handlerTwo).toHaveBeenCalledTimes(1);
    expect(handlerTwo).toHaveBeenCalledWith({ sessionId: "sid-2", delta: "two" });

    unsubscribeOne();
    expect(unlisten).not.toHaveBeenCalled();
    unsubscribeTwo();
    expect(unlisten).toHaveBeenCalledTimes(1);
  });
});
