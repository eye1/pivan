import { createSlice, type PayloadAction } from "@reduxjs/toolkit";

// ── Types ──

export type PiRpcActivityEntry =
  | { type: "text"; delta: string; ts: number }
  | { type: "thinking"; delta: string; ts: number }
  | { type: "tool-use"; id: string; name: string; input: unknown; editDiff?: string; ts: number }
  | {
      type: "tool-result";
      toolUseId: string;
      toolName?: string;
      filePath?: string;
      content: string;
      isError: boolean;
      ts: number;
    }
  | { type: "question"; id: string; method: string; label: string; options?: string[]; ts: number }
  | { type: "user-input"; text: string; ts: number }
  | { type: "status"; status: string; ts: number }
  | { type: "tool-call-streaming"; id: string; name: string; partialArgs: string; ts: number };

export type PiRpcSessionState = {
  sessionId: string;
  isConnected: boolean;
  isRunning: boolean;
  status: "disconnected" | "connecting" | "connected" | "idle" | "running" | "error";
  activityLog: PiRpcActivityEntry[];
  currentToolUse: { id: string; name: string; input: unknown } | null;
  activeQuestion: { id: string; method: string; params: unknown } | null;
  textBuffer: string;
  thinkingBuffer: string;
  error: string | null;
};

export interface PiRpcState {
  sessions: Record<string, PiRpcSessionState>;
  activeSessionId: string | null;
}

// ── Initial state ──

const createInitialSessionState = (sessionId: string): PiRpcSessionState => ({
  sessionId,
  isConnected: false,
  isRunning: false,
  status: "disconnected",
  activityLog: [],
  currentToolUse: null,
  activeQuestion: null,
  textBuffer: "",
  thinkingBuffer: "",
  error: null,
});

const initialState: PiRpcState = {
  sessions: {},
  activeSessionId: null,
};

// ── Helpers ──

const MAX_ACTIVITY_LOG = 200;

function addActivity(session: PiRpcSessionState, entry: PiRpcActivityEntry): void {
  session.activityLog.push(entry);
  if (session.activityLog.length > MAX_ACTIVITY_LOG) {
    session.activityLog = session.activityLog.slice(-MAX_ACTIVITY_LOG);
  }
}

// ── Slice ──

export const piRpcSlice = createSlice({
  name: "piRpc",
  initialState,
  reducers: {
    sessionConnecting(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) {
        state.sessions[sid] = createInitialSessionState(sid);
      }
      state.sessions[sid].status = "connecting";
      state.activeSessionId = sid;
    },

    sessionConnected(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].isConnected = true;
      state.sessions[sid].status = "connected";
      addActivity(state.sessions[sid], { type: "status", status: "connected", ts: Date.now() });
    },

    sessionDisconnected(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].isConnected = false;
      state.sessions[sid].status = "disconnected";
      state.sessions[sid].isRunning = false;
      addActivity(state.sessions[sid], { type: "status", status: "disconnected", ts: Date.now() });
    },

    sessionError(state, action: PayloadAction<{ sessionId: string; message: string; quiet?: boolean }>) {
      const { sessionId: sid, message, quiet } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].status = "error";
      state.sessions[sid].error = message;
      state.sessions[sid].isRunning = false;
      if (!quiet) {
        addActivity(state.sessions[sid], {
          type: "status",
          status: `error: ${message}`,
          ts: Date.now(),
        });
      }
    },

    turnRunning(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].isRunning = true;
      state.sessions[sid].status = "running";
      state.sessions[sid].textBuffer = "";
      state.sessions[sid].thinkingBuffer = "";
      state.sessions[sid].currentToolUse = null;
      state.sessions[sid].activeQuestion = null;
    },

    turnIdle(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].isRunning = false;
      state.sessions[sid].status = "idle";
      state.sessions[sid].textBuffer = "";
      state.sessions[sid].thinkingBuffer = "";
    },

    turnAborted(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].isRunning = false;
      state.sessions[sid].status = "idle";
      state.sessions[sid].textBuffer = "";
      state.sessions[sid].thinkingBuffer = "";
      addActivity(state.sessions[sid], {
        type: "status",
        status: "Operation aborted",
        ts: Date.now(),
      });
    },

    textReceived(state, action: PayloadAction<{ sessionId: string; delta: string }>) {
      const { sessionId: sid, delta } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      session.textBuffer += delta;
      // Accumulate into last text entry instead of creating per-delta entries
      const log = session.activityLog;
      const lastEntry = log.length > 0 ? log[log.length - 1] : null;
      if (lastEntry && lastEntry.type === "text") {
        lastEntry.delta += delta;
      } else {
        addActivity(session, { type: "text", delta, ts: Date.now() });
      }
    },

    thinkingReceived(state, action: PayloadAction<{ sessionId: string; delta: string }>) {
      const { sessionId: sid, delta } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      session.thinkingBuffer += delta;
      // Accumulate into last thinking entry instead of creating per-delta entries
      const log = session.activityLog;
      const lastEntry = log.length > 0 ? log[log.length - 1] : null;
      if (lastEntry && lastEntry.type === "thinking") {
        lastEntry.delta += delta;
      } else {
        addActivity(session, { type: "thinking", delta, ts: Date.now() });
      }
    },

    toolCallUpdate(
      state,
      action: PayloadAction<{
        sessionId: string;
        id: string;
        name: string;
        input: string;
      }>,
    ) {
      const { sessionId: sid, id, name, input } = action.payload;
      if (!state.sessions[sid]) return;
      // Ignore tool events arriving after abort
      if (!state.sessions[sid].isRunning) return;
      const log = state.sessions[sid].activityLog;
      // Find existing streaming entry for this tool call and update it
      let existing: (PiRpcActivityEntry & { type: "tool-call-streaming" }) | null = null;
      for (let i = log.length - 1; i >= 0; i--) {
        const entry = log[i];
        if (entry.type === "tool-call-streaming" && entry.id === id) {
          existing = entry;
          break;
        }
      }
      if (existing) {
        existing.partialArgs = input;
        existing.name = name || existing.name;
        existing.ts = Date.now();
      } else {
        addActivity(state.sessions[sid], {
          type: "tool-call-streaming",
          id,
          name: name || "",
          partialArgs: input,
          ts: Date.now(),
        });
      }
    },

    toolUseStarted(
      state,
      action: PayloadAction<{
        sessionId: string;
        id: string;
        name: string;
        input: unknown;
        editDiff?: string;
      }>,
    ) {
      const { sessionId: sid, id, name, input, editDiff } = action.payload;
      if (!state.sessions[sid]) return;
      // Ignore tool events arriving after abort
      if (!state.sessions[sid].isRunning) return;
      state.sessions[sid].currentToolUse = { id, name, input };
      // Remove all streaming entries — full tool-use replaces them
      const slog = state.sessions[sid].activityLog;
      for (let i = slog.length - 1; i >= 0; i--) {
        if (slog[i].type === "tool-call-streaming") {
          slog.splice(i, 1);
        }
      }
      addActivity(state.sessions[sid], {
        type: "tool-use",
        id: id,
        name,
        input,
        editDiff,
        ts: Date.now(),
      });
    },

    toolUseEnded(
      state,
      action: PayloadAction<{
        sessionId: string;
        toolUseId: string;
        content: string;
        isError: boolean;
        toolName?: string;
        filePath?: string;
      }>,
    ) {
      const { sessionId: sid, toolUseId, content, isError, toolName, filePath } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].currentToolUse = null;
      addActivity(state.sessions[sid], {
        type: "tool-result",
        toolUseId,
        content,
        isError,
        ts: Date.now(),
        ...(toolName ? { toolName } : {}),
        ...(filePath ? { filePath } : {}),
      });
    },

    questionReceived(
      state,
      action: PayloadAction<{
        sessionId: string;
        id: string;
        method: string;
        title?: string;
        options?: string[];
        message?: string;
      }>,
    ) {
      const { sessionId: sid, id, method, title, options, message } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].activeQuestion = { id, method, params: { title, options, message } };
      const label = title ?? message ?? `Question (${method})`;
      addActivity(state.sessions[sid], {
        type: "question",
        id,
        method,
        label,
        options,
        ts: Date.now(),
      });
    },

    questionAnswered(state, action: PayloadAction<{ sessionId: string; id: string }>) {
      const { sessionId: sid } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].activeQuestion = null;
    },

    userInputSent(state, action: PayloadAction<{ sessionId: string; text: string }>) {
      const { sessionId: sid, text } = action.payload;
      if (!state.sessions[sid]) return;
      addActivity(state.sessions[sid], { type: "user-input", text, ts: Date.now() });
    },

    clearActivity(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].activityLog = [];
      state.sessions[sid].textBuffer = "";
      state.sessions[sid].thinkingBuffer = "";
      state.sessions[sid].error = null;
    },

    clearError(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (state.sessions[sid]) {
        state.sessions[sid].error = null;
      }
    },

    loadHistory(
      state,
      action: PayloadAction<{
        sessionId: string;
        entries: Array<{ role: string; text: string }>;
      }>,
    ) {
      const { sessionId: sid, entries } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].activityLog = [];
      for (const entry of entries) {
        if (entry.role === "user") {
          addActivity(state.sessions[sid], {
            type: "user-input",
            text: entry.text,
            ts: Date.now(),
          });
        } else if (entry.role === "assistant") {
          addActivity(state.sessions[sid], { type: "text", delta: entry.text, ts: Date.now() });
        } else if (entry.role === "toolResult" || entry.role === "tool_result") {
          addActivity(state.sessions[sid], {
            type: "status",
            status: `[tool result] ${entry.text}`,
            ts: Date.now(),
          });
        } else if (entry.role === "status") {
          addActivity(state.sessions[sid], { type: "status", status: entry.text, ts: Date.now() });
        }
      }
    },

    sessionRemoved(state, action: PayloadAction<string>) {
      const sid = action.payload;
      delete state.sessions[sid];
      if (state.activeSessionId === sid) {
        // Switch to another session or clear
        const keys = Object.keys(state.sessions);
        state.activeSessionId = keys.length > 0 ? keys[keys.length - 1] : null;
      }
    },
  },
});

export const {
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
  loadHistory,
  sessionRemoved,
} = piRpcSlice.actions;

export default piRpcSlice.reducer;
