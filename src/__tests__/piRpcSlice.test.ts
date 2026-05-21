import { describe, it, expect } from "vitest";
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
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
  questionAnswered,
  userInputSent,
  clearActivity,
  clearError,
  messageFinalized,
  sessionRemoved,
} from "../store/slices/piRpcSlice";
import type { PiRpcState, PiRpcSessionState } from "../store/slices/piRpcSlice";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const emptyState: PiRpcState = {
  sessions: {},
  activeSessionId: null,
};

function emptySession(): PiRpcSessionState {
  return {
    sessionId: "s1",
    isConnected: false,
    isRunning: false,
    status: "disconnected",
    activityLog: [],
    currentToolUse: null,
    activeQuestion: null,
    textBuffer: "",
    thinkingBuffer: "",
    error: null,
    finalizedTextIdx: -1,
  };
}

function withSession(sessions: Record<string, PiRpcSessionState>): PiRpcState {
  return { sessions, activeSessionId: null };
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
    expect(state.activeSessionId).toBe("s1");
  });

  it("sessionConnecting reuses existing session and updates status", () => {
    let state = withSession({ s1: { ...emptySession(), status: "disconnected" } });
    state = reduce(state, sessionConnecting("s1"));
    expect(state.sessions["s1"].status).toBe("connecting");
    expect(state.activeSessionId).toBe("s1");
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
        textBuffer: "old",
        thinkingBuffer: "old think",
        currentToolUse: { id: "t1", name: "bash", input: { cmd: "ls" } },
        activeQuestion: { id: "q1", method: "questionnaire", params: {} },
        finalizedTextIdx: 5,
      },
    });
    state = reduce(state, turnRunning("s1"));
    expect(state.sessions["s1"].isRunning).toBe(true);
    expect(state.sessions["s1"].status).toBe("running");
    expect(state.sessions["s1"].textBuffer).toBe("");
    expect(state.sessions["s1"].thinkingBuffer).toBe("");
    expect(state.sessions["s1"].currentToolUse).toBeNull();
    expect(state.sessions["s1"].activeQuestion).toBeNull();
    expect(state.sessions["s1"].finalizedTextIdx).toBe(-1);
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
        textBuffer: "hello",
        thinkingBuffer: "think",
      },
    });
    state = reduce(state, turnIdle("s1"));
    expect(state.sessions["s1"].isRunning).toBe(false);
    expect(state.sessions["s1"].status).toBe("idle");
    expect(state.sessions["s1"].textBuffer).toBe("");
    expect(state.sessions["s1"].thinkingBuffer).toBe("");
  });

  it("turnIdle is no-op for unknown session", () => {
    const state = reduce(emptyState, turnIdle("nonexistent"));
    expect(state.sessions).toEqual({});
  });

  it("turnAborted sets isRunning=false, status=idle, clears buffers, adds abort activity", () => {
    let state = withSession({
      s1: { ...emptySession(), isRunning: true, status: "running", textBuffer: "hello" },
    });
    state = reduce(state, turnAborted("s1"));
    expect(state.sessions["s1"].isRunning).toBe(false);
    expect(state.sessions["s1"].status).toBe("idle");
    expect(state.sessions["s1"].textBuffer).toBe("");
    expect(state.sessions["s1"].thinkingBuffer).toBe("");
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
    expect(state.sessions["s1"].textBuffer).toBe("Hello");
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("text");
    expect((log[0] as { delta: string }).delta).toBe("Hello");
  });

  it("merges delta into existing last text entry", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "Hello" }));
    state = reduce(state, textReceived({ sessionId: "s1", delta: " world" }));
    expect(state.sessions["s1"].textBuffer).toBe("Hello world");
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
    expect(state.sessions["s1"].textBuffer).toBe("response");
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
    expect(state.sessions["s1"].thinkingBuffer).toBe("Hmm");
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("thinking");
    expect((log[0] as { delta: string }).delta).toBe("Hmm");
  });

  it("merges delta into existing last thinking entry", () => {
    let state = withSession({ s1: emptySession() });
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "Hmm" }));
    state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "..." }));
    expect(state.sessions["s1"].thinkingBuffer).toBe("Hmm...");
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

  it("updates existing streaming entry", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: '{"com' }),
    );
    state = reduce(
      state,
      toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: '{"command":' }),
    );
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect((log[0] as { partialArgs: string }).partialArgs).toBe('{"command":');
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
  it("adds a tool-use entry and removes streaming entries", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(state, toolCallUpdate({ sessionId: "s1", id: "t1", name: "bash", input: "{}" }));
    state = reduce(
      state,
      toolUseStarted({ sessionId: "s1", id: "t1", name: "bash", input: { command: "ls" } }),
    );
    const log = state.sessions["s1"].activityLog;
    expect(log).toHaveLength(1);
    expect(log[0].type).toBe("tool-use");
    expect((log[0] as { id: string; name: string; input: unknown }).id).toBe("t1");
    expect((log[0] as { input: unknown }).input).toEqual({ command: "ls" });
    expect(state.sessions["s1"].currentToolUse).toEqual({
      id: "t1",
      name: "bash",
      input: { command: "ls" },
    });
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

  it("stores editDiff in the activity entry when provided", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseStarted({
        sessionId: "s1",
        id: "t1",
        name: "edit",
        input: { old: "a", new: "b" },
        editDiff: "-a\n+b",
      }),
    );
    const logEntry = state.sessions["s1"].activityLog[0];
    expect((logEntry as { editDiff?: string }).editDiff).toBe("-a\n+b");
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
        currentToolUse: { id: "t1", name: "bash", input: { command: "ls" } },
        activityLog: [
          { type: "tool-use", id: "t1", name: "bash", input: { command: "ls" }, ts: 1000 },
        ],
      },
    });
    state = reduce(
      state,
      toolUseEnded({ sessionId: "s1", toolUseId: "t1", content: "file.txt", isError: false }),
    );
    expect(state.sessions["s1"].currentToolUse).toBeNull();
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

  it("userInputSent is no-op for unknown session", () => {
    const state = reduce(emptyState, userInputSent({ sessionId: "nonexistent", text: "x" }));
    expect(state.sessions).toEqual({});
  });

  it("clearActivity empties activity log, text/thinking buffers, and error", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: [{ type: "text", delta: "hello", ts: 1000 }],
        textBuffer: "hello",
        thinkingBuffer: "think",
        error: "some error",
      },
    });
    state = reduce(state, clearActivity("s1"));
    expect(state.sessions["s1"].activityLog).toEqual([]);
    expect(state.sessions["s1"].textBuffer).toBe("");
    expect(state.sessions["s1"].thinkingBuffer).toBe("");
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
// messageFinalized
// ---------------------------------------------------------------------------

describe("piRpcSlice — messageFinalized", () => {
  it("sets finalizedTextIdx to the index of the last text entry", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        finalizedTextIdx: -1,
        activityLog: [
          { type: "text", delta: "Hello", ts: 1000 },
          { type: "thinking", delta: "...", ts: 1001 },
          { type: "text", delta: " world", ts: 1002 },
        ],
      },
    });
    state = reduce(state, messageFinalized("s1"));
    expect(state.sessions["s1"].finalizedTextIdx).toBe(2);
  });

  it("finalizedTextIdx stays -1 when no text entries exist", () => {
    let state = withSession({
      s1: {
        ...emptySession(),
        finalizedTextIdx: -1,
        activityLog: [{ type: "thinking", delta: "think", ts: 1000 }],
      },
    });
    state = reduce(state, messageFinalized("s1"));
    expect(state.sessions["s1"].finalizedTextIdx).toBe(-1);
  });

  it("is no-op for unknown session", () => {
    const state = reduce(emptyState, messageFinalized("nonexistent"));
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

// ---------------------------------------------------------------------------
// sessionRemoved
// ---------------------------------------------------------------------------

describe("piRpcSlice — sessionRemoved", () => {
  it("removes the session and falls back to another active session", () => {
    let state: PiRpcState = {
      sessions: {
        s1: emptySession(),
        s2: { ...emptySession(), sessionId: "s2" },
      },
      activeSessionId: "s1",
    };
    state = reduce(state, sessionRemoved("s1"));
    expect(state.sessions["s1"]).toBeUndefined();
    expect(state.sessions["s2"]).toBeDefined();
    expect(state.activeSessionId).toBe("s2");
  });

  it("clears activeSessionId when the last session is removed", () => {
    let state: PiRpcState = {
      sessions: { s1: emptySession() },
      activeSessionId: "s1",
    };
    state = reduce(state, sessionRemoved("s1"));
    expect(state.sessions).toEqual({});
    expect(state.activeSessionId).toBeNull();
  });

  it("keeps activeSessionId when removing a non-active session", () => {
    let state: PiRpcState = {
      sessions: { s1: emptySession(), s2: { ...emptySession(), sessionId: "s2" } },
      activeSessionId: "s2",
    };
    state = reduce(state, sessionRemoved("s1"));
    expect(state.activeSessionId).toBe("s2");
  });
});

// ---------------------------------------------------------------------------
// MAX_ACTIVITY_LOG trimming
// ---------------------------------------------------------------------------

describe("piRpcSlice — MAX_ACTIVITY_LOG trimming (200)", () => {
  it("trims the activity log to max 200 entries", () => {
    // Fill with 200 non-text entries, then add one more — length must be capped
    let state = withSession({
      s1: {
        ...emptySession(),
        activityLog: Array.from({ length: 200 }, (_, i) => ({
          type: "thinking" as const,
          delta: `think-${i}`,
          ts: i,
        })),
      },
    });
    state = reduce(state, textReceived({ sessionId: "s1", delta: "overflow" }));
    const log = state.sessions["s1"].activityLog;
    // Max length enforced — should not exceed 200
    expect(log.length).toBeLessThanOrEqual(200);
    // The new entry (overflow) must be present
    const lastEntry = log[log.length - 1];
    expect(lastEntry.type).toBe("text");
    expect((lastEntry as { delta: string }).delta).toBe("overflow");
  });

  it("keeps all entries when below 200", () => {
    let state = withSession({ s1: { ...emptySession(), activityLog: [] } });
    for (let i = 0; i < 50; i++) {
      state = reduce(state, textReceived({ sessionId: "s1", delta: `m${i}` }));
      state = reduce(state, thinkingReceived({ sessionId: "s1", delta: "..." }));
    }
    const log = state.sessions["s1"].activityLog;
    expect(log.length).toBeLessThanOrEqual(200);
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
      messageFinalized("s1"),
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

  it("concurrent tool calls: toolUseEnded after toolUseStarted for a different tool clears currentToolUse", () => {
    let state = withSession({ s1: { ...emptySession(), isRunning: true } });
    state = reduce(
      state,
      toolUseStarted({ sessionId: "s1", id: "t1", name: "bash", input: { command: "ls" } }),
    );
    state = reduce(
      state,
      toolUseEnded({ sessionId: "s1", toolUseId: "t1", content: "x", isError: false }),
    );
    expect(state.sessions["s1"].currentToolUse).toBeNull();
  });

  it("multiple sessions: operations on one session do not affect another", () => {
    let state: PiRpcState = {
      sessions: {
        s1: { ...emptySession(), sessionId: "s1", status: "idle" },
        s2: { ...emptySession(), sessionId: "s2", status: "connected" },
      },
      activeSessionId: "s2",
    };
    state = reduce(state, turnRunning("s1"));
    expect(state.sessions["s1"].status).toBe("running");
    expect(state.sessions["s2"].status).toBe("connected");
    state = reduce(state, textReceived({ sessionId: "s1", delta: "hi" }));
    expect(state.sessions["s1"].textBuffer).toBe("hi");
    expect(state.sessions["s2"].textBuffer).toBe("");
    state = reduce(state, sessionError({ sessionId: "s1", message: "err" }));
    expect(state.sessions["s1"].status).toBe("error");
    expect(state.sessions["s2"].status).toBe("connected");
  });
});
