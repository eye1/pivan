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
    ["text", onPiRpcText, "pi-rpc:text", { sessionId: "s1", text: "hello" }],
    ["thinking", onPiRpcThinking, "pi-rpc:thinking", { sessionId: "s1", text: "hmm" }],
    ["thinking-end", onPiRpcThinkingEnd, "pi-rpc:thinking-end", { sessionId: "s1" }],
    ["message-end", onPiRpcMessageEnd, "pi-rpc:message-end", { sessionId: "s1" }],
    ["tool-use", onPiRpcToolUse, "pi-rpc:tool-use", { sessionId: "s1", id: "tool-1" }],
    ["tool-result", onPiRpcToolResult, "pi-rpc:tool-result", { sessionId: "s1", id: "tool-1" }],
    [
      "file-editing",
      onPiRpcFileEditing,
      "pi-rpc:file-editing",
      { sessionId: "s1", path: "src/a.ts" },
    ],
    ["file-edited", onPiRpcFileEdited, "pi-rpc:file-edited", { sessionId: "s1", path: "src/a.ts" }],
    [
      "toolcall-update",
      onPiRpcToolCallUpdate,
      "pi-rpc:toolcall-update",
      { sessionId: "s1", id: "tool-1" },
    ],
    ["question", onPiRpcQuestion, "pi-rpc:question", { sessionId: "s1", id: "q-1" }],
    ["done", onPiRpcDone, "pi-rpc:done", { sessionId: "s1" }],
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
    "subscribes to %s events and forwards payloads",
    async (_label, subscribe, eventName, payload) => {
      const handler = vi.fn();
      const unlisten = vi.fn();
      mockListen.mockImplementationOnce(
        (_: string, callback: (event: { payload: unknown }) => void) => {
          callback({ payload });
          return Promise.resolve(unlisten);
        },
      );

      const result = await subscribe(handler as never);

      expect(result).toBe(unlisten);
      expect(mockListen).toHaveBeenCalledTimes(1);
      expect(mockListen.mock.calls[0]?.[0]).toBe(eventName);
      expect(handler).toHaveBeenCalledWith(payload);
    },
  );
});
