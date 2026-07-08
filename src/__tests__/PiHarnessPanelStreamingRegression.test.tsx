import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PiHarnessPanel } from "../surfaces/PiHarnessPanel";
import { createTestStore } from "./factories";
import { installResizeObserverMock, renderWithProviders } from "./test-utils";

const { handlers, unlisten, subscribeCalls } = vi.hoisted(() => ({
  handlers: {} as Record<string, ((payload: any) => void) | undefined>,
  unlisten: vi.fn(),
  subscribeCalls: [] as string[],
}));

vi.mock("../services/piRpcEvents", () => {
  const subscribe = (name: string) =>
    vi.fn(async (cb: (payload: any) => void) => {
      subscribeCalls.push(name);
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

vi.mock("../services/piRpc", () => ({
  piRpcHydrateActivityEntry: vi.fn(),
  piRpcLoadSessionActivity: vi.fn(),
  piRpcSendInput: vi.fn(),
  piRpcSendAnswer: vi.fn(),
  piRpcSendRaw: vi.fn(() => Promise.resolve()),
}));

vi.mock("../services/workspace", () => ({
  scanCurrentWorkspace: vi.fn(),
  readWorkspaceFile: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(() => Promise.resolve()),
}));

vi.mock("../lib/nativeGitSync", () => ({
  isNativePiGitSyncEnabled: () => false,
}));

vi.mock("../store/thunks/harnessThunks", () => ({
  processPiRpcFileEdited: (payload: unknown) => ({
    type: "harness/processPiRpcFileEdited",
    payload,
  }),
}));

function createStreamingStore() {
  return createTestStore({
    piRpc: {
      sessions: {
        s1: {
          sessionId: "s1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activityLog: [],
          activeQuestion: null,
          error: null,
        },
      },
    },
  });
}

async function flushPiEventSetup() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("PiHarnessPanel — Pi RPC streaming regression", () => {
  beforeEach(() => {
    installResizeObserverMock();
    vi.clearAllMocks();
    subscribeCalls.length = 0;
    Object.keys(handlers).forEach((key) => delete handlers[key]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps listeners subscribed and preserves exact streamed chunks across parent rerenders", async () => {
    vi.useFakeTimers();
    const store = createStreamingStore();
    const { rerender } = renderWithProviders(
      <PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={() => undefined} />,
      { store },
    );
    await flushPiEventSetup();

    const initialSubscribeCount = subscribeCalls.length;
    expect(initialSubscribeCount).toBeGreaterThan(0);

    act(() => {
      handlers.thinking?.({ sessionId: "s1", delta: "I " });
      handlers.thinking?.({ sessionId: "s1", delta: "need " });
    });

    rerender(<PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={() => undefined} />);
    await flushPiEventSetup();

    expect(unlisten).not.toHaveBeenCalled();
    expect(subscribeCalls).toHaveLength(initialSubscribeCount);

    act(() => {
      handlers.thinking?.({ sessionId: "s1", delta: "to find " });
      handlers.thinking?.({ sessionId: "s1", delta: "the answer." });
      handlers.thinkingEnd?.({ sessionId: "s1" });
      handlers.text?.({ sessionId: "s1", delta: "This " });
    });

    rerender(<PiHarnessPanel sessionId="s1" draftText="" onDraftTextChange={() => undefined} />);
    await flushPiEventSetup();

    expect(unlisten).not.toHaveBeenCalled();
    expect(subscribeCalls).toHaveLength(initialSubscribeCount);

    act(() => {
      handlers.text?.({ sessionId: "s1", delta: "repo " });
      handlers.text?.({ sessionId: "s1", delta: "is stable." });
      vi.advanceTimersByTime(20);
    });

    const activityLog = store.getState().piRpc.sessions.s1.activityLog;
    const thinking = activityLog.find((entry) => entry.type === "thinking");
    const text = activityLog.find((entry) => entry.type === "text");

    expect(thinking?.delta).toBe("I need to find the answer.");
    expect(text?.delta).toBe("This repo is stable.");
  });
});
