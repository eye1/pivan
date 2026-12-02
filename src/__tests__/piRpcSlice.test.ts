import { describe, it, expect, vi } from "vitest";
import {
  piRpcSlice,
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  turnRunning,
  turnIdle,
  turnAborted,
  textReceived,
  thinkingReceived,
  thinkingEnded,
  messageFinalized,
  compactionStarted,
  compactionEnded,
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
  questionAnswered,
  userInputSent,
  initialPromptSent,
  sessionPathUpdated,
  activityLoaded,
  activityHydrateRefsRestored,
  compactHydrationFailed,
  compactHydrationReleased,
  compactHydrationStarted,
  compactHydrationSucceeded,
  clearActivity,
  clearError,
  sessionRemoved,
} from "../features/session-interaction/state/piRpcSlice";
import type {
  PiRpcState,
  PiRpcSessionState,
} from "../features/session-interaction/state/piRpcSlice";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const emptyState: PiRpcState = {
  sessions: {},
};

function emptySession(): PiRpcSessionState {
  return {
    sessionId: "s1",
    isConnected: false,
    isRunning: false,
    status: "disconnected",
    activityLog: [],
    activeQuestion: null,
    error: null,
    activeSessionPath: null,
  };
}

function withSession(sessions: Record<string, PiRpcSessionState>): PiRpcState {
  return { sessions };
}

function reduce(
  state: PiRpcState,
  action: ReturnType<(typeof piRpcSlice.actions)[keyof typeof piRpcSlice.actions]>,
): PiRpcState {
  return piRpcSlice.reducer(state, action) as PiRpcState;
}

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

describe("piRpcSlice — session lifecycle", () => {
  it("sessionConnecting creates session if new and sets status", () => {
    const state = reduce(emptyState, sessionConnecting("s1"));
    expect(state.sessions["s1"]).toBeDefined();
    expect(state.sessions["s1"].status).toBe("connecting");
    expect(state.sessions["s1"].isConnected).toBe(false);
  });

  it("sessionConnecting reuses existing session and updates status", () => {
    let state = withSession({ s1: { ...emptySession(), status: "disconnected" } });
    state = reduce(state, sessionConnecting("s1"));
    expect(state.sessions["s1"].status).toBe("connecting");
  });

  it("sessionConnected sets isConnected and adds status entry", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, sessionConnected("s1"));
    expect(state.sessions["s1"].isConnected).toBe(true);
    expect(state.sessions["s1"].status).toBe("connected");
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("status");
    expect((log[0] as { status: string }).status).toBe("connected");
  });

  it("sessionConnected is no-op for unknown session", () => {
    const state = reduce(emptyState, sessionConnected("nonexistent"));
    expect(state.sessions).toEqual({});
  });

  it("sessionDisconnected sets isConnected=false and adds status entry", () => {
    let state = withSession({
      s1: { ...emptySession(), isConnected: true, status: "connected", isRunning: true },
    });
    state = reduce(state, sessionDisconnected("s1"));
    expect(state.sessions["s1"].isConnected).toBe(false);
    expect(state.sessions["s1"].status).toBe("disconnected");
    expect(state.sessions["s1"].isRunning).toBe(false);
    const statusEntry = state.sessions["s1"].activityLog[0];
    expect(statusEntry.type).toBe("status");
    expect((statusEntry as { status: string }).status).toBe("disconnected");
  });

  it("sessionDisconnected is no-op for unknown session", () => {
    const state = reduce(emptyState, sessionDisconnected("nonexistent"));
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// turnRunning / turnIdle / turnAborted
// ---------------------------------------------------------------------------

describe("piRpcSlice — turn lifecycle", () => {
  it("turnRunning sets isRunning, status=running, resets buffers and tracking", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        status: "idle",
        activeQuestion: { id: "q1", method: "questionnaire", params: {} },
      },
    });
    state = reduce(state, turnRunning("s1"));
    expect(state.sessions["s1"].isRunning).toBe(true);
    expect(state.sessions["s1"].status).toBe("running");
    expect(state.sessions["s1"].activeQuestion).toBeNull();
  });

  it("turnRunning is no-op for unknown session", () => {
    const state = reduce(emptyState, turnRunning("nonexistent"));
    expect(state.sessions).toEqual({});
  });

  it("turnIdle sets isRunning=false, status=idle, clears text/thinking buffers", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        isRunning: true,
        status: "running",
      },
    });
    state = reduce(state, turnIdle("s1"));
    expect(state.sessions["s1"].isRunning).toBe(false);
    expect(state.sessions["s1"].status).toBe("idle");
  });

  it("turnIdle is no-op for unknown session", () => {
    const state = reduce(emptyState, turnIdle("nonexistent"));
    expect(state.sessions).toEqual({});
  });

  it("turnAborted sets isRunning=false, status=idle, clears buffers, adds abort activity", () => {
    let state = withSession({
      s1: { ...emptySession(), isRunning: true, status: "running" },
    });
    state = reduce(state, turnAborted("s1"));
    expect(state.sessions["s1"].isRunning).toBe(false);
    expect(state.sessions["s1"].status).toBe("idle");
    const lastEntry = state.sessions["s1"].activityLog[0];
    expect(lastEntry.type).toBe("status");
    expect((lastEntry as { status: string }).status).toBe("Operation aborted");
  });

  it("turnAborted is no-op for unknown session", () => {
    const state = reduce(emptyState, turnAborted("nonexistent"));
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// textReceived — accumulation, merging, new-entry creation
// ---------------------------------------------------------------------------

describe("piRpcSlice — textReceived", () => {
  it("adds a new text entry when activity log is empty", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "Hello" }));
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("text");
    expect((log[0] as { delta: string }).delta).toBe("Hello");
  });

  it("merges delta into existing last text entry", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "Hello" }));
    state = reduce(state, textReceived({ sessionId: "s1", delta: " world" }));
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect((log[0] as { delta: string }).delta).toBe("Hello world");
  });

  it("creates a new text entry when last entry is not text", () => {
    let state = withSession({ s1: emptySession() });
    // First add a thinking entry
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "think" }));
    // Then a text entry — should create new
    state = reduce(state, textReceived({ sessionId: "s1", delta: "response" }));
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    expect(log[0].type).toBe("thinking");
    expect(log[1].type).toBe("text");
    expect((log[1] as { delta: string }).delta).toBe("response");
  });

  it("is no-op for unknown session", () => {
    const state = reduce(emptyState, textReceived({ sessionId: "nonexistent", delta: "x" }));
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// thinkingReceived — accumulation and merging
// ---------------------------------------------------------------------------

describe("piRpcSlice — thinkingReceived", () => {
  it("adds a new thinking entry when activity log is empty", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "Hmm" }));
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("thinking");
    expect((log[0] as { delta: string }).delta).toBe("Hmm");
  });

  it("merges delta into existing last thinking entry", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "Hmm" }));
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "..." }));
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect((log[0] as { delta: string }).delta).toBe("Hmm...");
  });

  it("creates a new thinking entry when last entry is not thinking", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "text" }));
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "think" }));
    expect(state.sessions["s1"].activityLog).toHaveLength(2);
    expect(state.sessions["s1"].activityLog[1].type).toBe("thinking");
  });

  it("marks the latest thinking entry complete on thinkingEnded", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "first" }));
    state = reduce(state, thinkingEnded("s1"));

    const thinking = state.sessions["s1"].activityLog[0];
    expect(thinking.type).toBe("thinking");
    expect((thinking as { complete?: boolean }).complete).toBe(true);
  });

  it("starts a new thinking entry after the previous thinking entry completed", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "first" }));
    state = reduce(state, thinkingEnded("s1"));
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "second" }));

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    expect((log[0] as { complete?: boolean }).complete).toBe(true);
    expect((log[1] as { delta: string; complete?: boolean }).delta).toBe("second");
    expect((log[1] as { complete?: boolean }).complete).toBeUndefined();
  });

  it("thinkingEnded is no-op for unknown session", () => {
    const state = reduce(emptyState, thinkingEnded("nonexistent"));
    expect(state.sessions).toEqual({});
  });

  it("is no-op for unknown session", () => {
    const state = reduce(emptyState, thinkingReceived({ sessionId: "nonexistent", delta: "x" }));
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// toolCallUpdate — streaming partial args
// ---------------------------------------------------------------------------

describe("piRpcSlice — toolCallUpdate", () => {
  it("creates a new streaming entry on first update", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: '{"com' }),
    );
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("tool-call-streaming");
    expect((log[0] as { id: string; name: string }).id).toBe("t1");
    expect((log[0] as { partialArgs: string }).partialArgs).toBe('{"com');
  });

  it("updates an existing streaming entry without moving its pending start", () => {
    const dateNow = vi.spyOn(Date, "now").mockReturnValue(1_000);
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: '{"com' }),
    );
    dateNow.mockReturnValue(9_000);
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: '{"command":' }),
    );
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect((log[0] as { partialArgs: string }).partialArgs).toBe('{"command":');
    expect((log[0] as { startedAt?: number }).startedAt).toBe(1_000);
    expect(log[0].ts).toBe(9_000);
    dateNow.mockRestore();
  });

  it("updates name if provided in a later call", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(state, toolCallUpdate({ sessionId: "s1", id: "t1", name: "", input: "{}" }));
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "write", input: '{"path"' }),
    );
    expect((state.sessions["s1"].activityLog[0] as { name: string }).name).toBe("write");
  });

  it("ignores updates when session is not running (abort during streaming)", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: false } });
    state = reduce(state, toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: "{}" }));
    expect(state.sessions["s1"].activityLog).toHaveLength(0);
  });

  it("is no-op for unknown session", () => {
    const state = reduce(
      emptyState,
      toolCallUpdate({ sessionId: "nonexistent", id: "t1", name: "bash", input: "{}" }),
    );
    expect(state.sessions).toEqual({});
  });

  it("handles multiple concurrent tool streaming entries", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(state, toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: "{}" }));
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t2", name: "write", input: '{"p' }),
    );
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    expect((log[0] as { id: string }).id).toBe("t1");
    expect((log[1] as { id: string }).id).toBe("t2");
  });
});

// ---------------------------------------------------------------------------
// toolUseStarted — full tool-use replaces streaming entries
// ---------------------------------------------------------------------------

describe("piRpcSlice — toolUseStarted", () => {
  it("adds a tool-use entry and carries the matching streaming pending start", () => {
    const dateNow = vi.spyOn(Date, "now").mockReturnValue(1_000);
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(state, toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: "{}" }));
    dateNow.mockReturnValue(9_000);
    state = reduce(
      state,
      toolUseStarted({ sessionId: "s1", id: "t1", name: "bash", input: { command: "ls" } }),
    );
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("tool-use");
    expect((log[0] as { id: string; name: string; input: unknown }).id).toBe("t1");
    expect((log[0] as { input: unknown }).input).toEqual({ command: "ls" });
    expect((log[0] as { startedAt?: number }).startedAt).toBe(1_000);
    expect(log[0].ts).toBe(9_000);
    dateNow.mockRestore();
  });

  it("removes all streaming entries across tool IDs", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(state, toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: "{}" }));
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t2", name: "write", input: "{}" }),
    );
    state = reduce(
      state,
      toolUseStarted({ sessionId: "s1", id: "t2", name: "write", input: { path: "/f.txt" } }),
    );
    // All streaming entries removed, only the tool-use remains
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("tool-use");
  });

  it("ignores when session is not running (abort during streaming)", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: false } });
    state = reduce(state, toolUseStarted({ sessionId: "s1", id: "t1", name: "bash", input: {} }));
    expect(state.sessions["s1"].activityLog).toHaveLength(0);
  });

  it("is no-op for unknown session", () => {
    const state = reduce(
      emptyState,
      toolUseStarted({ sessionId: "nonexistent", id: "t1", name: "b", input: {} }),
    );
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// toolUseEnded — tool result entry, clears currentToolUse
// ---------------------------------------------------------------------------

describe("piRpcSlice — toolUseEnded", () => {
  it("adds a tool-result entry and clears currentToolUse", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        isRunning: true,
        activityLog: [
          { type: "tool-use", id: "t1", name: "bash", input: { command: "ls" }, ts: 1000 },
        ],
      },
    });
    state = reduce(
      state,
      toolUseEnded({ sessionId: "s1", toolUseId: "t1", content: "file.txt", isError: false }),
    );
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    const result = log[1];
    expect(result.type).toBe("tool-result");
    expect((result as { toolUseId: string; content: string; isError: boolean }).toolUseId).toBe(
      "t1",
    );
    expect((result as { content: string }).content).toBe("file.txt");
    expect((result as { isError: boolean }).isError).toBe(false);
  });

  it("stores toolName and filePath when provided", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "t1",
        content: "ok",
        isError: false,
        toolName: "write",
        filePath: "/f.txt",
      }),
    );
    const result = state.sessions["s1"].activityLog[0];
    expect((result as { toolName?: string }).toolName).toBe("write");
    expect((result as { filePath?: string }).filePath).toBe("/f.txt");
  });

  it("stores the inline diffPayload on the tool-result entry", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "t1",
        content: "ok",
        isError: false,
        toolName: "edit",
        filePath: "/f.txt",
        diffPayload: { before: "old", after: "new" },
      }),
    );
    const result = state.sessions["s1"].activityLog[0];
    expect((result as { diffPayload?: unknown }).diffPayload).toEqual({
      before: "old",
      after: "new",
    });
  });

  it("omits successful read file contents while preserving path and result metadata", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "read-1",
        content: "line one\nline two",
        isError: false,
        toolName: "read",
        filePath: "src/App.tsx",
      }),
    );
    const result = state.sessions["s1"].activityLog[0];
    expect((result as { content: string }).content).toBe("");
    expect((result as { toolName?: string }).toolName).toBe("read");
    expect((result as { filePath?: string }).filePath).toBe("src/App.tsx");
    expect((result as { resultMeta?: string }).resultMeta).toBe("2 lines · 17 chars");
    expect((result as { readSize?: unknown }).readSize).toEqual({
      lines: 2,
      chars: 17,
      bytes: 17,
      label: "2 lines · 17 chars",
    });
    expect((result as { exactResultBytes?: unknown }).exactResultBytes).toBeUndefined();
  });

  it("infers read metadata from the matching tool-use before omitting contents", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        isRunning: true,
        activityLog: [
          { type: "tool-use", id: "read-1", name: "read", input: { path: "src/App.tsx" }, ts: 1 },
        ],
      },
    });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "read-1",
        content: "line one\nline two",
        isError: false,
      }),
    );
    const result = state.sessions["s1"].activityLog[1];
    expect((result as { content: string }).content).toBe("");
    expect((result as { toolName?: string }).toolName).toBe("read");
    expect((result as { filePath?: string }).filePath).toBe("src/App.tsx");
    expect((result as { resultMeta?: string }).resultMeta).toBe("2 lines · 17 chars");
    expect((result as { readSize?: unknown }).readSize).toEqual({
      lines: 2,
      chars: 17,
      bytes: 17,
      label: "2 lines · 17 chars",
    });
    expect((result as { exactResultBytes?: unknown }).exactResultBytes).toBeUndefined();
  });

  it("stores exact UTF-8 result bytes for non-read tool results", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "t1",
        content: "ππ",
        isError: false,
        toolName: "bash",
      }),
    );
    const result = state.sessions["s1"].activityLog[0];
    expect((result as { exactResultBytes?: number }).exactResultBytes).toBe(4);
  });

  it("stores completed tool-call duration from the matching stable start timestamp", () => {
    const dateNow = vi.spyOn(Date, "now").mockReturnValue(5_500);
    let state = withSession({
      s1: {
        ...emptySession(),
        isRunning: true,
        activityLog: [
          {
            type: "tool-use",
            id: "t1",
            name: "bash",
            input: { command: "npm test" },
            ts: 2_000,
            startedAt: 1_000,
          },
        ],
      },
    });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "t1",
        content: "failed",
        isError: true,
        toolName: "bash",
      }),
    );
    const result = state.sessions["s1"].activityLog[1];
    expect((result as { durationMs?: number }).durationMs).toBe(4_500);
    expect((result as { isError: boolean }).isError).toBe(true);
    dateNow.mockRestore();
  });

  it("omits duration metadata when no matching start timestamp exists", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "missing-start",
        content: "ok",
        isError: false,
        toolName: "bash",
      }),
    );
    const result = state.sessions["s1"].activityLog[0];
    expect((result as { durationMs?: number }).durationMs).toBeUndefined();
  });

  it("marks errors with isError=true", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "t1",
        content: "permission denied",
        isError: true,
      }),
    );
    const result = state.sessions["s1"].activityLog[0];
    expect((result as { isError: boolean }).isError).toBe(true);
  });

  it("is no-op for unknown session", () => {
    const state = reduce(
      emptyState,
      toolUseEnded({ sessionId: "nonexistent", toolUseId: "t1", content: "x", isError: false }),
    );
    expect(state.sessions).toEqual({});
  });

  it("interleaved tool results receive correct metadata from their tool-use", () => {
    // Simulate: write starts, bash starts, write ends, bash ends
    // Each result should get the correct tool name from its paired tool-use
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });

    // Start write tool (t1)
    state = reduce(
      state,
      toolUseStarted({ sessionId: "s1", id: "t1", name: "write", input: { path: "/f.txt" } }),
    );
    // Start bash tool (t2)
    state = reduce(
      state,
      toolUseStarted({ sessionId: "s1", id: "t2", name: "bash", input: { command: "ls" } }),
    );
    // End write tool first
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "t1",
        content: "ok",
        isError: false,
        toolName: "write",
        filePath: "/f.txt",
      }),
    );
    // End bash tool second
    state = reduce(
      state,
      toolUseEnded({
        sessionId: "s1",
        toolUseId: "t2",
        content: "file1.txt",
        isError: false,
        toolName: "bash",
      }),
    );
    // Both results are in the log — verify correct metadata per result
    const results = state.sessions["s1"].activityLog.filter((e) => e.type === "tool-result");
    expect(results).toHaveLength(2);
    expect((results[0] as { toolUseId: string; toolName?: string }).toolUseId).toBe("t1");
    expect((results[0] as { toolName?: string }).toolName).toBe("write");
    expect((results[1] as { toolUseId: string; toolName?: string }).toolUseId).toBe("t2");
    expect((results[1] as { toolName?: string }).toolName).toBe("bash");
  });
});

// ---------------------------------------------------------------------------
// questionReceived / questionAnswered
// ---------------------------------------------------------------------------

describe("piRpcSlice — question lifecycle", () => {
  it("questionReceived sets activeQuestion and adds activity entry", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      questionReceived({
        sessionId: "s1",
        id: "q1",
        method: "questionnaire",
        title: "Choose",
        options: ["A", "B"],
      }),
    );
    expect(state.sessions["s1"].activeQuestion).toEqual({
      id: "q1",
      method: "questionnaire",
      params: { title: "Choose", options: ["A", "B"], message: undefined },
    });
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("question");
    expect((log[0] as { id: string; method: string }).id).toBe("q1");
    expect((log[0] as { label: string }).label).toBe("Choose");
  });

  it("questionReceived uses message as label when title is absent", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      questionReceived({
        sessionId: "s1",
        id: "q1",
        method: "text",
        message: "What is your name?",
      }),
    );
    expect((state.sessions["s1"].activityLog[0] as { label: string }).label).toBe(
      "What is your name?",
    );
  });

  it("questionReceived falls back to Question(method) when no title or message", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(state, questionReceived({ sessionId: "s1", id: "q1", method: "confirm" }));
    expect((state.sessions["s1"].activityLog[0] as { label: string }).label).toBe(
      "Question (confirm)",
    );
  });

  it("questionAnswered clears activeQuestion", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activeQuestion: { id: "q1", method: "questionnaire", params: {} },
      },
    });
    state = reduce(state, questionAnswered({ sessionId: "s1", id: "q1" }));
    expect(state.sessions["s1"].activeQuestion).toBeNull();
  });

  it("questionAnswered is no-op for unknown session", () => {
    const state = reduce(emptyState, questionAnswered({ sessionId: "nonexistent", id: "q1" }));
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// userInputSent / clearActivity
// ---------------------------------------------------------------------------

describe("piRpcSlice — user input and activity clear", () => {
  it("userInputSent adds a user-input activity entry", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, userInputSent({ sessionId: "s1", text: "hello" }));
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("user-input");
    expect((log[0] as { text: string }).text).toBe("hello");
  });

  it("keeps image metadata on only the originating input entry", () => {
    let state = withSession({ s1: emptySession(), s2: emptySession() });
    state = reduce(state, userInputSent({ sessionId: "s1", text: "Look", imageCount: 2 }));
    state = reduce(state, userInputSent({ sessionId: "s1", text: "Next" }));
    state = reduce(state, userInputSent({ sessionId: "s2", text: "Other" }));
    expect(state.sessions.s1.activityLog[0]).toMatchObject({
      type: "user-input",
      text: "Look",
      imageCount: 2,
    });
    expect(state.sessions.s1.activityLog[1]).not.toHaveProperty("imageCount");
    expect(state.sessions.s2.activityLog[0]).not.toHaveProperty("imageCount");
  });

  it("userInputSent is no-op for unknown session", () => {
    const state = reduce(emptyState, userInputSent({ sessionId: "nonexistent", text: "x" }));
    expect(state.sessions).toEqual({});
  });

  it("initialPromptSent captures the exact Kanban dispatcher prompt in activity", () => {
    let state = withSession({ s1: emptySession() });
    const text = "You are the single Pivan Kanban task-run session.\n\nTask: T0175";
    state = reduce(
      state,
      initialPromptSent({
        sessionId: "s1",
        text,
        source: "kanban-dispatcher",
        runId: "workflow-1",
        taskPath: "/ws/task",
        cockpitSessionId: 7,
      }),
    );

    const entry = state.sessions["s1"].activityLog[0];
    expect(entry.type).toBe("initial-prompt");
    expect(entry).toMatchObject({
      text,
      source: "kanban-dispatcher",
      runId: "workflow-1",
      cockpitSessionId: 7,
    });
  });

  it("does not let final prompt echo overwrite a previous assistant entry after user input", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "previous assistant" }));
    state = reduce(state, userInputSent({ sessionId: "s1", text: "next prompt" }));
    state = reduce(state, messageFinalized({ sessionId: "s1", text: "next prompt" }));

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ type: "text", delta: "previous assistant" });
    expect(log[1]).toMatchObject({ type: "user-input", text: "next prompt" });
  });

  it("does not finalize assistant text across an initial-prompt boundary", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "old assistant" }));
    state = reduce(
      state,
      initialPromptSent({ sessionId: "s1", text: "new task prompt", source: "manual" }),
    );
    state = reduce(state, messageFinalized({ sessionId: "s1", text: "new task prompt" }));

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ type: "text", delta: "old assistant" });
    expect(log[1]).toMatchObject({ type: "initial-prompt", text: "new task prompt" });
  });

  it("finalizes current assistant text without reaching across the last user input", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "previous assistant" }));
    state = reduce(state, userInputSent({ sessionId: "s1", text: "next prompt" }));
    state = reduce(state, textReceived({ sessionId: "s1", delta: "partial answer" }));
    state = reduce(state, messageFinalized({ sessionId: "s1", text: "final answer" }));

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(3);
    expect(log[0]).toMatchObject({ type: "text", delta: "previous assistant" });
    expect(log[1]).toMatchObject({ type: "user-input", text: "next prompt" });
    expect(log[2]).toMatchObject({ type: "text", delta: "final answer" });
  });

  it("appends assistant finalization when the role-filtered router confirms assistant output", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, userInputSent({ sessionId: "s1", text: "next prompt" }));
    state = reduce(
      state,
      messageFinalized({ sessionId: "s1", text: "assistant answer", appendIfMissing: true }),
    );

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ type: "user-input", text: "next prompt" });
    expect(log[1]).toMatchObject({ type: "text", delta: "assistant answer" });
  });

  it("records an active session path without replacing loaded activity", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: [{ type: "status", status: "connected", ts: 1 }],
      },
    });

    state = reduce(
      state,
      sessionPathUpdated({ sessionId: "s1", sessionPath: "/tmp/pi-session.jsonl" }),
    );

    expect(state.sessions["s1"].activeSessionPath).toBe("/tmp/pi-session.jsonl");
    expect(state.sessions["s1"].activityLog).toEqual([
      { type: "status", status: "connected", ts: 1 },
    ]);
  });

  it("does not append a duplicate final text entry when durable history already has the same assistant message", () => {
    const terminalHandoff = [
      "Terminal handoff",
      "PR: https://github.com/example-org/repohub-gui/pull/667",
      "Validation: local-full passed",
      "Next action: close eligible",
    ].join("\n");
    let state = withSession({ s1: emptySession() });
    state = reduce(
      state,
      activityLoaded({
        sessionId: "s1",
        entries: [
          { type: "user-input", text: "summarize T0784", ts: 900 },
          {
            type: "compact",
            id: "text:1000",
            title: "Assistant",
            detail: "Terminal handoff…",
            originalType: "text",
            ts: 1000,
            hydrateRef: {
              sessionPath: "/tmp/pi-session.jsonl",
              lineNumber: 42,
              messageId: "msg-t0784-handoff",
              blockIndex: 0,
            },
          },
        ],
      }),
    );

    state = reduce(
      state,
      messageFinalized({
        sessionId: "s1",
        text: terminalHandoff,
        appendIfMissing: true,
        messageId: "msg-t0784-handoff",
      }),
    );

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(2);
    expect(log[1]).toMatchObject({ type: "compact", originalType: "text" });
    expect(log.some((entry) => entry.type === "text" && entry.delta === terminalHandoff)).toBe(
      false,
    );
  });

  it("keeps identical assistant final text visible in separate turns", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, userInputSent({ sessionId: "s1", text: "first prompt" }));
    state = reduce(
      state,
      messageFinalized({
        sessionId: "s1",
        text: "same answer",
        appendIfMissing: true,
        messageId: "msg-1",
      }),
    );
    state = reduce(state, userInputSent({ sessionId: "s1", text: "second prompt" }));
    state = reduce(
      state,
      messageFinalized({
        sessionId: "s1",
        text: "same answer",
        appendIfMissing: true,
        messageId: "msg-2",
      }),
    );

    const assistantTextEntries = state.sessions["s1"].activityLog.filter(
      (entry) => entry.type === "text" && entry.delta === "same answer",
    );
    expect(assistantTextEntries).toHaveLength(2);
  });

  it("clearActivity empties activity log, text/thinking buffers, and error", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: [{ type: "text", delta: "hello", ts: 1000 }],
        error: "some error",
      },
    });
    state = reduce(state, clearActivity("s1"));
    expect(state.sessions["s1"].activityLog).toEqual([]);
    expect(state.sessions["s1"].error).toBeNull();
  });

  it("clearActivity is no-op for unknown session", () => {
    const state = reduce(emptyState, clearActivity("nonexistent"));
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// clearError
// ---------------------------------------------------------------------------

describe("piRpcSlice — clearError", () => {
  it("clears the error field", () => {
    let state = withSession({ s1: { ...emptySession(), error: "something broke" } });
    state = reduce(state, clearError("s1"));
    expect(state.sessions["s1"].error).toBeNull();
  });

  it("is no-op for unknown session", () => {
    const state = reduce(emptyState, clearError("nonexistent"));
    expect(state.sessions).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// sessionError
// ---------------------------------------------------------------------------

describe("piRpcSlice — sessionError", () => {
  it("sets status=error, error message, isRunning=false, and adds status activity", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true, status: "running" } });
    state = reduce(state, sessionError({ sessionId: "s1", message: "connection lost" }));
    expect(state.sessions["s1"].status).toBe("error");
    expect(state.sessions["s1"].error).toBe("connection lost");
    expect(state.sessions["s1"].isRunning).toBe(false);
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("status");
    expect((log[0] as { status: string }).status).toBe("error: connection lost");
  });

  it("quiet mode suppresses the activity entry", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, sessionError({ sessionId: "s1", message: "quiet error", quiet: true }));
    expect(state.sessions["s1"].status).toBe("error");
    expect(state.sessions["s1"].error).toBe("quiet error");
    expect(state.sessions["s1"].activityLog).toHaveLength(0);
  });

  it("is no-op for unknown session", () => {
    const state = reduce(emptyState, sessionError({ sessionId: "nonexistent", message: "err" }));
    expect(state.sessions).toEqual({});
  });
});

it("clears activeSessionId when the last session is removed", () => {
  let state: PiRpcState = {
    sessions: { s1: emptySession() },
  };
  state = reduce(state, sessionRemoved("s1"));
  expect(state.sessions).toEqual({});
});

// ---------------------------------------------------------------------------
// Compaction lifecycle
// ---------------------------------------------------------------------------

describe("piRpcSlice — compaction lifecycle", () => {
  it("marks overflow compaction as running and records CLI-equivalent status", () => {
    let state = withSession({ s1: { ...emptySession(), status: "idle", error: "old" } });

    state = reduce(state, compactionStarted({ sessionId: "s1", reason: "overflow" }));

    expect(state.sessions["s1"].status).toBe("running");
    expect(state.sessions["s1"].isRunning).toBe(true);
    expect(state.sessions["s1"].error).toBeNull();
    expect((state.sessions["s1"].activityLog[0] as { status: string }).status).toBe(
      "Context overflow detected, Auto-compacting...",
    );
  });

  it("keeps the session running when overflow compaction will retry", () => {
    let state = withSession({ s1: { ...emptySession(), status: "running", isRunning: true } });

    state = reduce(
      state,
      compactionEnded({ sessionId: "s1", reason: "overflow", willRetry: true }),
    );

    expect(state.sessions["s1"].status).toBe("running");
    expect(state.sessions["s1"].isRunning).toBe(true);
    expect((state.sessions["s1"].activityLog[0] as { status: string }).status).toBe(
      "Context auto-compacted; continuing…",
    );
  });

  it.each(["manual", "threshold", "overflow"])(
    "keeps %s cancellation nonterminal until authoritative settlement",
    (reason) => {
      let state = withSession({ s1: { ...emptySession(), status: "running", isRunning: true } });
      state = reduce(state, compactionStarted({ sessionId: "s1", reason }));
      state = reduce(state, compactionEnded({ sessionId: "s1", reason, aborted: true }));
      expect(state.sessions.s1.isRunning).toBe(true);
      expect(state.sessions.s1.status).toBe("running");
      expect(state.sessions.s1.liveResponse?.compacting).toBe(false);
      state = reduce(state, turnIdle("s1"));
      expect(state.sessions.s1.isRunning).toBe(false);
    },
  );

  it("does not revive an idle run or claim success from a missing result", () => {
    let state = withSession({ s1: { ...emptySession(), status: "idle", isRunning: false } });
    state = reduce(
      state,
      compactionEnded({ sessionId: "s1", reason: "manual", outcomeUnknown: true }),
    );
    expect(state.sessions.s1.isRunning).toBe(false);
    expect(state.sessions.s1.activityLog.at(-1)).toMatchObject({
      status: "Compaction ended; result unavailable",
    });
  });

  it("shows compaction failure without settling before the authoritative boundary", () => {
    let state = withSession({ s1: { ...emptySession(), status: "running", isRunning: true } });

    state = reduce(
      state,
      compactionEnded({
        sessionId: "s1",
        reason: "overflow",
        errorMessage: "Context overflow recovery failed",
      }),
    );

    expect(state.sessions["s1"].status).toBe("running");
    expect(state.sessions["s1"].isRunning).toBe(true);
    expect(state.sessions["s1"].error).toBe("Context overflow recovery failed");
    state = reduce(state, turnIdle("s1"));
    expect(state.sessions["s1"].status).toBe("error");
    expect(state.sessions["s1"].isRunning).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Activity log viewport compaction
// ---------------------------------------------------------------------------

describe("piRpcSlice — activity log viewport compaction", () => {
  it("keeps all activity entries and compacts only entries older than the latest 200", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: Array.from({ length: 400 }, (_, i) => ({
          type: "thinking" as const,
          delta: `think-${i}`,
          ts: i,
        })),
      },
    });

    state = reduce(state, textReceived({ sessionId: "s1", delta: "overflow" }));

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(401);
    expect(log.slice(0, 201).every((entry) => entry.type === "compact")).toBe(true);
    expect(log.slice(201).every((entry) => entry.type !== "compact")).toBe(true);
    const lastEntry = log[log.length - 1];
    expect(lastEntry.type).toBe("text");
    expect((lastEntry as { delta: string }).delta).toBe("overflow");
  });

  it("does not compact entries while the latest full window has 200 entries", () => {
    let state = withSession({ s1: { ...emptySession(), activityLog: [] } });
    for (let i = 0; i < 100; i++) {
      state = reduce(state, textReceived({ sessionId: "s1", delta: `m${i}` }));
      state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "..." }));
    }
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(200);
    expect(log.every((entry) => entry.type !== "compact")).toBe(true);
  });

  it("keeps the latest 1000 diff results raw even when older than the full activity window", () => {
    const activityLog = Array.from({ length: 1100 }, (_, i) => ({
      type: "tool-result" as const,
      toolUseId: `tool-${i}`,
      toolName: "edit",
      filePath: `/src/file-${i}.ts`,
      diffPayload: { before: "a", after: "b" },
      content: "ok",
      isError: false,
      ts: i,
    }));
    let state = withSession({ s1: { ...emptySession(), activityLog } });

    state = reduce(state, textReceived({ sessionId: "s1", delta: "overflow" }));

    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1101);
    expect(log.slice(0, 100).every((entry) => entry.type === "compact")).toBe(true);
    expect(log.slice(100, 1100).every((entry) => entry.type === "tool-result")).toBe(true);
  });

  it("degrades older inline diff rows to compact results once the body budget is spent", () => {
    const big = "x".repeat(400_000);
    const activityLog = Array.from({ length: 6 }, (_, i) => ({
      type: "tool-result" as const,
      toolUseId: `tool-${i}`,
      toolName: "edit",
      filePath: `/src/file-${i}.ts`,
      diffPayload: { before: big, after: `${big}y` },
      content: "ok",
      isError: false,
      ts: i,
    }));
    let state = withSession({ s1: { ...emptySession(), activityLog } });

    state = reduce(state, textReceived({ sessionId: "s1", delta: "overflow" }));

    const log = state.sessions["s1"].activityLog;
    const newest = log[5];
    const oldest = log[0];
    expect(newest).toMatchObject({ type: "tool-result", diffPayload: { before: big } });
    expect(oldest).toMatchObject({ type: "compact", originalType: "tool-result" });
    expect(oldest).not.toHaveProperty("diffPayload");
  });

  it("carries durable hydrate refs onto compacted historical entries", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: Array.from({ length: 201 }, (_, i) => ({
          type: "text" as const,
          delta: `assistant-${i}`,
          ts: i,
          hydrateRef: {
            sessionPath: "/tmp/session.jsonl",
            lineNumber: i + 1,
            messageId: `message-${i}`,
            blockIndex: 0,
          },
        })),
      },
    });

    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "overflow" }));

    const first = state.sessions["s1"].activityLog[0];
    expect(first.type).toBe("compact");
    expect(first.type === "compact" ? first.hydrateRef?.messageId : null).toBe("message-0");
  });

  it("restores durable hydrate refs onto already compacted rows from full session history", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: [
          {
            type: "compact" as const,
            id: "text:1",
            title: "Assistant",
            detail: "assistant-1",
            meta: "1 line · 11 chars",
            originalType: "text",
            ts: 1,
          },
        ],
      },
    });

    state = reduce(
      state,
      activityHydrateRefsRestored({
        sessionId: "s1",
        entries: [
          {
            type: "text" as const,
            delta: "assistant-1",
            ts: 1,
            hydrateRef: {
              sessionPath: "/tmp/session.jsonl",
              lineNumber: 1,
              messageId: "message-1",
              blockIndex: 0,
            },
          },
        ],
      }),
    );

    expect(state.sessions["s1"].activityLog[0]).toMatchObject({
      type: "compact",
      hydrateRef: { messageId: "message-1" },
    });
  });

  it("restores durable hydrate refs from session history before live entries are compacted", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: Array.from({ length: 201 }, (_, i) => ({
          type: "text" as const,
          delta: `assistant-${i}`,
          ts: i,
        })),
      },
    });

    state = reduce(
      state,
      activityHydrateRefsRestored({
        sessionId: "s1",
        sessionPath: "/tmp/session.jsonl",
        entries: Array.from({ length: 201 }, (_, i) => ({
          type: "text" as const,
          delta: `assistant-${i}`,
          ts: i,
          hydrateRef: {
            sessionPath: "/tmp/session.jsonl",
            lineNumber: i + 1,
            messageId: `message-${i}`,
            blockIndex: 0,
          },
        })),
      }),
    );

    expect(state.sessions["s1"].activeSessionPath).toBe("/tmp/session.jsonl");

    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "overflow" }));

    const first = state.sessions["s1"].activityLog[0];
    expect(first.type).toBe("compact");
    expect(first.type === "compact" ? first.hydrateRef?.messageId : null).toBe("message-0");
  });

  it("restores durable hydrate refs for live tool-use and tool-result entries", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: [
          { type: "tool-use", id: "call-1", name: "bash", input: { command: "echo ok" }, ts: 1 },
          {
            type: "tool-result",
            toolUseId: "call-1",
            toolName: "bash",
            content: "ok",
            isError: false,
            ts: 2,
          },
        ],
      },
    });

    state = reduce(
      state,
      activityHydrateRefsRestored({
        sessionId: "s1",
        entries: [
          {
            type: "tool-use",
            id: "call-1",
            name: "bash",
            input: { command: "echo ok" },
            ts: 1,
            hydrateRef: {
              sessionPath: "/tmp/session.jsonl",
              lineNumber: 10,
              messageId: "assistant-1",
              blockIndex: 0,
              toolUseId: "call-1",
            },
          },
          {
            type: "tool-result",
            toolUseId: "call-1",
            toolName: "bash",
            content: "ok",
            isError: false,
            ts: 2,
            hydrateRef: {
              sessionPath: "/tmp/session.jsonl",
              lineNumber: 11,
              messageId: "result-1",
              toolUseId: "call-1",
            },
          },
        ],
      }),
    );

    expect(state.sessions["s1"].activityLog[0]).toMatchObject({
      type: "tool-use",
      hydrateRef: { messageId: "assistant-1" },
    });
    expect(state.sessions["s1"].activityLog[1]).toMatchObject({
      type: "tool-result",
      hydrateRef: { messageId: "result-1" },
    });
  });

  it("stores hydrated compact content for the current session and records failures", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: [
          {
            type: "compact" as const,
            id: "text:1",
            title: "Assistant",
            originalType: "text",
            ts: 1,
            hydrateRef: { sessionPath: "/tmp/session.jsonl", lineNumber: 1 },
          },
        ],
      },
    });

    state = reduce(state, compactHydrationStarted({ sessionId: "s1", compactId: "text:1" }));
    expect(state.sessions["s1"].activityLog[0]).toMatchObject({ hydrateStatus: "loading" });

    state = reduce(
      state,
      compactHydrationSucceeded({
        sessionId: "s1",
        compactId: "text:1",
        entry: { type: "text", delta: "full original", ts: 1 },
      }),
    );
    expect(state.sessions["s1"].activityLog[0]).toMatchObject({
      hydrateStatus: "loaded",
      hydratedEntry: { type: "text", delta: "full original" },
    });

    state = reduce(state, compactHydrationReleased({ sessionId: "s1", compactId: "text:1" }));
    expect(state.sessions["s1"].activityLog[0]).toMatchObject({
      type: "compact",
      id: "text:1",
    });
    expect(
      (
        state.sessions["s1"].activityLog[0] as Extract<
          PiRpcSessionState["activityLog"][number],
          { type: "compact" }
        >
      ).hydratedEntry,
    ).toBeUndefined();

    state = reduce(state, compactHydrationStarted({ sessionId: "s1", compactId: "text:1" }));
    state = reduce(
      state,
      compactHydrationFailed({ sessionId: "s1", compactId: "text:1", error: "missing" }),
    );
    expect(state.sessions["s1"].activityLog[0]).toMatchObject({
      hydrateStatus: "error",
      hydrateError: "missing",
    });
  });

  it("supports no-ref hydration attempts and ignores stale in-flight hydration after release", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: [
          {
            type: "compact" as const,
            id: "text:no-ref",
            title: "Assistant",
            originalType: "text",
            ts: 1,
          },
        ],
      },
    });

    state = reduce(state, compactHydrationStarted({ sessionId: "s1", compactId: "text:no-ref" }));
    expect(state.sessions["s1"].activityLog[0]).toMatchObject({ hydrateStatus: "loading" });

    state = reduce(state, compactHydrationReleased({ sessionId: "s1", compactId: "text:no-ref" }));
    state = reduce(
      state,
      compactHydrationSucceeded({
        sessionId: "s1",
        compactId: "text:no-ref",
        entry: { type: "text", delta: "late original", ts: 1 },
      }),
    );

    const compact = state.sessions["s1"].activityLog[0] as Extract<
      PiRpcSessionState["activityLog"][number],
      { type: "compact" }
    >;
    expect(compact.hydrateStatus).toBeUndefined();
    expect(compact.hydratedEntry).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe("piRpcSlice — edge cases", () => {
  it("abort during streaming: turnAborted clears buffers, tool events are ignored after abort", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true, status: "running" } });
    // Simulate some streaming
    state = reduce(state, textReceived({ sessionId: "s1", delta: "hello" }));
    state = reduce(state, toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: "{}" }));
    // Abort
    state = reduce(state, turnAborted("s1"));
    expect(state.sessions["s1"].isRunning).toBe(false);
    // Subsequent tool events should be ignored
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: '{"command": "rm"}' }),
    );
    state = reduce(state, toolUseStarted({ sessionId: "s1", id: "t1", name: "bash", input: {} }));
    // Only the pre-abort entries + abort status should remain
    const log = state.sessions["s1"].activityLog;
    const streamingCount = log.filter((e) => e.type === "tool-call-streaming").length;
    expect(streamingCount).toBe(1); // Only the pre-abort one
    const toolUseCount = log.filter((e) => e.type === "tool-use").length;
    expect(toolUseCount).toBe(0); // Post-abort tool use was ignored
  });

  it("empty state: all reducers are no-ops when sessions is empty", () => {
    const state = emptyState;
    const actions = [
      sessionConnected("s1"),
      sessionDisconnected("s1"),
      sessionError({ sessionId: "s1", message: "x" }),
      turnRunning("s1"),
      turnIdle("s1"),
      turnAborted("s1"),
      textReceived({ sessionId: "s1", delta: "x" }),
      thinkingReceived({ sessionId: "s1", delta: "x" }),
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "b", input: "{}" }),
      toolUseStarted({ sessionId: "s1", id: "t1", name: "b", input: {} }),
      toolUseEnded({ sessionId: "s1", toolUseId: "t1", content: "x", isError: false }),
      questionReceived({ sessionId: "s1", id: "q1", method: "q" }),
      questionAnswered({ sessionId: "s1", id: "q1" }),
      userInputSent({ sessionId: "s1", text: "x" }),
      clearActivity("s1"),
      clearError("s1"),
    ];
    for (const action of actions) {
      const result = reduce(state, action);
      expect(result.sessions).toEqual({});
    }
  });

  it("idle state: tool events not arriving during idle are ignored", () => {
    const state = withSession({ s1: { ...emptySession(), isRunning: false, status: "idle" } });
    // tool-use events should be ignored when not running
    const afterTool = reduce(
      state,
      toolUseStarted({ sessionId: "s1", id: "t1", name: "b", input: {} }),
    );
    expect(afterTool.sessions["s1"].activityLog).toEqual([]);
    const afterUpdate = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "b", input: "{}" }),
    );
    expect(afterUpdate.sessions["s1"].activityLog).toEqual([]);
  });

  it("multiple sessions: operations on one session do not affect another", () => {
    let state: PiRpcState = {
      sessions: {
        s1: { ...emptySession(), sessionId: "s1", status: "idle" },
        s2: { ...emptySession(), sessionId: "s2", status: "connected" },
      },
    };
    state = reduce(state, turnRunning("s1"));
    expect(state.sessions["s1"].status).toBe("running");
    expect(state.sessions["s2"].status).toBe("connected");
    state = reduce(state, textReceived({ sessionId: "s1", delta: "hi" }));
    state = reduce(state, sessionError({ sessionId: "s1", message: "err" }));
    expect(state.sessions["s1"].status).toBe("error");
    expect(state.sessions["s2"].status).toBe("connected");
  });
});
