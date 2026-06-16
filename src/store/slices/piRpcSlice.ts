import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcDiffPayload } from "../../types";

// ── Types ──

export interface ReadResultSizeMetadata {
  lines: number;
  chars: number;
  bytes: number;
  label: string;
}

export interface PiRpcActivityHydrateRef {
  sessionPath: string;
  lineNumber?: number;
  messageId?: string;
  blockIndex?: number;
  toolUseId?: string;
}

export type PiRpcHydratableActivityEntry =
  | { type: "text"; delta: string; ts: number; hydrateRef?: PiRpcActivityHydrateRef }
  | {
      type: "thinking";
      delta: string;
      ts: number;
      complete?: boolean;
      hydrateRef?: PiRpcActivityHydrateRef;
    }
  | {
      type: "tool-use";
      id: string;
      name: string;
      input: unknown;
      ts: number;
      hydrateRef?: PiRpcActivityHydrateRef;
    }
  | {
      type: "tool-result";
      toolUseId: string;
      toolName?: string;
      filePath?: string;
      diffRecordId?: string;
      diffPayload?: PiRpcDiffPayload;
      content: string;
      isError: boolean;
      ts: number;
      resultMeta?: string;
      readSize?: ReadResultSizeMetadata;
      hydrateRef?: PiRpcActivityHydrateRef;
    };

export type PiRpcActivityEntry =
  | PiRpcHydratableActivityEntry
  | { type: "question"; id: string; method: string; label: string; options?: string[]; ts: number }
  | { type: "user-input"; text: string; ts: number }
  | {
      type: "initial-prompt";
      text: string;
      ts: number;
      source: "kanban-dispatcher" | "manual";
      runId?: string;
      taskPath?: string;
      cockpitSessionId?: number;
    }
  | { type: "status"; status: string; ts: number }
  | { type: "tool-call-streaming"; id: string; name: string; partialArgs: string; ts: number }
  | {
      type: "compact";
      id: string;
      title: string;
      detail?: string;
      meta?: string;
      originalType: string;
      ts: number;
      hydrateRef?: PiRpcActivityHydrateRef;
      hydrateStatus?: "loading" | "loaded" | "error";
      hydrateError?: string;
      hydratedEntry?: PiRpcHydratableActivityEntry;
      toolUseId?: string;
      toolName?: string;
      filePath?: string;
      diffRecordId?: string;
      isError?: boolean;
      resultMeta?: string;
      readSize?: ReadResultSizeMetadata;
    };

export type PiRpcSessionState = {
  sessionId: string;
  isConnected: boolean;
  isRunning: boolean;
  status: "disconnected" | "connecting" | "connected" | "idle" | "running" | "error";
  activityLog: PiRpcActivityEntry[];
  activeQuestion: { id: string; method: string; params: unknown } | null;
  error: string | null;
};

/** @public */
export interface PiRpcState {
  sessions: Record<string, PiRpcSessionState>;
}

// ── Initial state ──

const createInitialSessionState = (sessionId: string): PiRpcSessionState => ({
  sessionId,
  isConnected: false,
  isRunning: false,
  status: "disconnected",
  activityLog: [],
  activeQuestion: null,
  error: null,
});

const initialState: PiRpcState = {
  sessions: {},
};

// ── Helpers ──

const FULL_ACTIVITY_WINDOW = 100;
const DIFF_ACTIVITY_WINDOW = 1000;
const STREAMING_TOOL_ARGS_PREVIEW_CHARS = 8_000;
const COMPACT_DETAIL_CHARS = 180;

function textSummary(text: string, maxChars = COMPACT_DETAIL_CHARS): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars)}…`;
}

function byteLength(value: unknown): number {
  if (typeof value === "string") return value.length;
  try {
    return JSON.stringify(value).length;
  } catch {
    return 0;
  }
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function measureReadResultSize(text: string): ReadResultSizeMetadata {
  const lines = text.length === 0 ? 0 : text.split("\n").length;
  const chars = text.length;
  return {
    lines,
    chars,
    bytes: utf8ByteLength(text),
    label: `${lines} ${lines === 1 ? "line" : "lines"} · ${chars} ${chars === 1 ? "char" : "chars"}`,
  };
}

function lineCharMeta(text: string): string {
  return measureReadResultSize(text).label;
}

function compactionStatusLabel(reason: string): string {
  if (reason === "manual") return "Compacting context...";
  if (reason === "overflow") return "Context overflow detected, Auto-compacting...";
  return "Auto-compacting...";
}

function toolInputPath(input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  if (!raw) return "";
  return (raw.file_path as string) ?? (raw.path as string) ?? "";
}

function toolInputDetail(input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  if (!raw) return "";
  const path = toolInputPath(input);
  const command = raw.command as string | undefined;
  return path || command || textSummary(JSON.stringify(input));
}

function hydratableEntryRef(entry: PiRpcActivityEntry): PiRpcActivityHydrateRef | undefined {
  if (
    entry.type === "text" ||
    entry.type === "thinking" ||
    entry.type === "tool-use" ||
    entry.type === "tool-result"
  ) {
    return entry.hydrateRef;
  }
  return undefined;
}

function compactHydrationFields(entry: PiRpcActivityEntry) {
  const hydrateRef = hydratableEntryRef(entry);
  return hydrateRef ? { hydrateRef } : {};
}

function compactActivityEntry(entry: PiRpcActivityEntry): PiRpcActivityEntry {
  if (entry.type === "compact") return entry;
  switch (entry.type) {
    case "text":
      return {
        type: "compact",
        id: `text:${entry.ts}`,
        title: "Assistant",
        detail: textSummary(entry.delta),
        meta: lineCharMeta(entry.delta),
        originalType: entry.type,
        ts: entry.ts,
        ...compactHydrationFields(entry),
      };
    case "thinking":
      return {
        type: "compact",
        id: `thinking:${entry.ts}`,
        title: "Thinking",
        detail: textSummary(entry.delta),
        meta: lineCharMeta(entry.delta),
        originalType: entry.type,
        ts: entry.ts,
        ...compactHydrationFields(entry),
      };
    case "tool-use":
      return {
        type: "compact",
        id: `tool-use:${entry.id}`,
        title: `Tool: ${entry.name}`,
        detail: toolInputDetail(entry.input),
        meta: `input ${byteLength(entry.input)} chars`,
        originalType: entry.type,
        ts: entry.ts,
        toolUseId: entry.id,
        toolName: entry.name,
        ...(toolInputPath(entry.input) ? { filePath: toolInputPath(entry.input) } : {}),
        ...compactHydrationFields(entry),
      };
    case "tool-result": {
      const diffMeta = entry.diffPayload?.hunks?.length
        ? ` · ${entry.diffPayload.hunks.length} hunks`
        : "";
      const resultMeta = entry.resultMeta ?? lineCharMeta(entry.content);
      return {
        type: "compact",
        id: `tool-result:${entry.toolUseId}:${entry.ts}`,
        title: entry.toolName ? `Result: ${entry.toolName}` : "Tool result",
        detail: entry.filePath || textSummary(entry.content),
        meta: `${entry.isError ? "error" : resultMeta}${diffMeta}`,
        originalType: entry.type,
        ts: entry.ts,
        toolUseId: entry.toolUseId,
        ...(entry.toolName ? { toolName: entry.toolName } : {}),
        ...(entry.filePath ? { filePath: entry.filePath } : {}),
        ...(entry.diffRecordId ? { diffRecordId: entry.diffRecordId } : {}),
        isError: entry.isError,
        resultMeta,
        ...(entry.readSize ? { readSize: entry.readSize } : {}),
        ...compactHydrationFields(entry),
      };
    }
    case "question":
      return {
        type: "compact",
        id: `question:${entry.id}`,
        title: "Question",
        detail: entry.label,
        meta: entry.method,
        originalType: entry.type,
        ts: entry.ts,
      };
    case "user-input":
      return {
        type: "compact",
        id: `user:${entry.ts}`,
        title: "User",
        detail: textSummary(entry.text),
        meta: lineCharMeta(entry.text),
        originalType: entry.type,
        ts: entry.ts,
      };
    case "initial-prompt":
      return {
        type: "compact",
        id: `initial-prompt:${entry.ts}`,
        title: "Initial prompt",
        detail: textSummary(entry.text),
        meta: lineCharMeta(entry.text),
        originalType: entry.type,
        ts: entry.ts,
      };
    case "status":
      return {
        type: "compact",
        id: `status:${entry.ts}`,
        title: "Status",
        detail: entry.status,
        originalType: entry.type,
        ts: entry.ts,
      };
    case "tool-call-streaming":
      return {
        type: "compact",
        id: `streaming:${entry.id}`,
        title: `Streaming: ${entry.name || "tool"}`,
        detail: textSummary(entry.partialArgs),
        meta: `${entry.partialArgs.length} chars`,
        originalType: entry.type,
        ts: entry.ts,
      };
  }
}

function isDiffActivityEntry(entry: PiRpcActivityEntry): boolean {
  return entry.type === "tool-result" && Boolean(entry.diffRecordId || entry.diffPayload);
}

function compactHistoricalActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  const fullActivityStart = Math.max(0, log.length - FULL_ACTIVITY_WINDOW);
  let diffEntriesSeenFromNewest = 0;
  const keepRaw = new Array<boolean>(log.length).fill(false);

  for (let index = log.length - 1; index >= 0; index -= 1) {
    const entry = log[index];
    if (index >= fullActivityStart) {
      keepRaw[index] = true;
    }
    if (isDiffActivityEntry(entry)) {
      diffEntriesSeenFromNewest += 1;
      if (diffEntriesSeenFromNewest <= DIFF_ACTIVITY_WINDOW) {
        keepRaw[index] = true;
      }
    }
  }

  return log.map((entry, index) => (keepRaw[index] ? entry : compactActivityEntry(entry)));
}

function trimAndCompactActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  return compactHistoricalActivity(log);
}

function addActivity(session: PiRpcSessionState, entry: PiRpcActivityEntry): void {
  session.activityLog.push(entry);
  session.activityLog = trimAndCompactActivity(session.activityLog);
}

function findCompactEntry(
  session: PiRpcSessionState,
  compactId: string,
): Extract<PiRpcActivityEntry, { type: "compact" }> | null {
  return (
    session.activityLog.find(
      (entry): entry is Extract<PiRpcActivityEntry, { type: "compact" }> =>
        entry.type === "compact" && entry.id === compactId,
    ) ?? null
  );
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

    sessionError(
      state,
      action: PayloadAction<{ sessionId: string; message: string; quiet?: boolean }>,
    ) {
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
      state.sessions[sid].activeQuestion = null;
    },

    turnIdle(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].isRunning = false;
      state.sessions[sid].status = "idle";
    },

    turnAborted(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].isRunning = false;
      state.sessions[sid].status = "idle";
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
      // Accumulate into last incomplete thinking entry instead of creating per-delta entries
      const log = session.activityLog;
      const lastEntry = log.length > 0 ? log[log.length - 1] : null;
      if (lastEntry && lastEntry.type === "thinking" && !lastEntry.complete) {
        lastEntry.delta += delta;
      } else {
        addActivity(session, { type: "thinking", delta, ts: Date.now() });
      }
    },

    thinkingEnded(state, action: PayloadAction<string>) {
      const session = state.sessions[action.payload];
      if (!session) return;
      for (let i = session.activityLog.length - 1; i >= 0; i--) {
        const entry = session.activityLog[i];
        if (entry.type === "thinking") {
          entry.complete = true;
          return;
        }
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
      const previewInput =
        input.length > STREAMING_TOOL_ARGS_PREVIEW_CHARS
          ? `${input.slice(0, STREAMING_TOOL_ARGS_PREVIEW_CHARS)}…`
          : input;
      if (existing) {
        existing.partialArgs = previewInput;
        existing.name = name || existing.name;
        existing.ts = Date.now();
      } else {
        addActivity(state.sessions[sid], {
          type: "tool-call-streaming",
          id,
          name: name || "",
          partialArgs: previewInput,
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
      }>,
    ) {
      const { sessionId: sid, id, name, input } = action.payload;
      if (!state.sessions[sid]) return;
      // Ignore tool events arriving after abort
      if (!state.sessions[sid].isRunning) return;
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
        diffRecordId?: string;
        diffPayload?: PiRpcDiffPayload;
      }>,
    ) {
      const {
        sessionId: sid,
        toolUseId,
        content,
        isError,
        toolName,
        filePath,
        diffRecordId,
        diffPayload,
      } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const matchingToolUse = session.activityLog.find(
        (entry): entry is Extract<PiRpcActivityEntry, { type: "tool-use" }> =>
          entry.type === "tool-use" && entry.id === toolUseId,
      );
      const resolvedToolName = toolName ?? matchingToolUse?.name;
      const resolvedFilePath = filePath ?? toolInputPath(matchingToolUse?.input);
      const omitReadContent = resolvedToolName === "read" && Boolean(resolvedFilePath) && !isError;
      const readSize = omitReadContent ? measureReadResultSize(content) : null;
      addActivity(session, {
        type: "tool-result",
        toolUseId,
        content: omitReadContent ? "" : content,
        isError,
        ts: Date.now(),
        ...(resolvedToolName ? { toolName: resolvedToolName } : {}),
        ...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
        ...(diffRecordId ? { diffRecordId } : {}),
        ...(diffPayload && !diffRecordId ? { diffPayload } : {}),
        ...(readSize ? { resultMeta: readSize.label, readSize } : {}),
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

    initialPromptSent(
      state,
      action: PayloadAction<{
        sessionId: string;
        text: string;
        source: "kanban-dispatcher" | "manual";
        runId?: string;
        taskPath?: string;
        cockpitSessionId?: number;
      }>,
    ) {
      const { sessionId: sid, text, source, runId, taskPath, cockpitSessionId } = action.payload;
      if (!state.sessions[sid]) return;
      addActivity(state.sessions[sid], {
        type: "initial-prompt",
        text,
        source,
        ts: Date.now(),
        ...(runId ? { runId } : {}),
        ...(taskPath ? { taskPath } : {}),
        ...(cockpitSessionId !== undefined ? { cockpitSessionId } : {}),
      });
    },

    compactionStarted(state, action: PayloadAction<{ sessionId: string; reason: string }>) {
      const { sessionId: sid, reason } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      session.isRunning = true;
      session.status = "running";
      session.error = null;
      addActivity(session, {
        type: "status",
        status: compactionStatusLabel(reason),
        ts: Date.now(),
      });
    },

    compactionEnded(
      state,
      action: PayloadAction<{
        sessionId: string;
        reason: string;
        aborted?: boolean;
        willRetry?: boolean;
        errorMessage?: string;
      }>,
    ) {
      const { sessionId: sid, reason, aborted, willRetry, errorMessage } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;

      if (errorMessage) {
        session.status = "error";
        session.error = errorMessage;
        session.isRunning = false;
        addActivity(session, { type: "status", status: `error: ${errorMessage}`, ts: Date.now() });
        return;
      }

      if (aborted) {
        session.status = "idle";
        session.isRunning = false;
        addActivity(session, {
          type: "status",
          status: reason === "manual" ? "Compaction cancelled" : "Auto-compaction cancelled",
          ts: Date.now(),
        });
        return;
      }

      session.status = willRetry ? "running" : "idle";
      session.isRunning = Boolean(willRetry);
      addActivity(session, {
        type: "status",
        status: willRetry ? "Compaction complete; retrying..." : "Compaction complete",
        ts: Date.now(),
      });
    },

    activityLoaded(
      state,
      action: PayloadAction<{ sessionId: string; entries: PiRpcActivityEntry[] }>,
    ) {
      const { sessionId: sid, entries } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].activityLog = trimAndCompactActivity(entries);
      state.sessions[sid].error = null;
    },

    compactHydrationStarted(
      state,
      action: PayloadAction<{ sessionId: string; compactId: string }>,
    ) {
      const { sessionId: sid, compactId } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const entry = findCompactEntry(session, compactId);
      if (!entry || !entry.hydrateRef || entry.hydrateStatus === "loaded") return;
      entry.hydrateStatus = "loading";
      entry.hydrateError = undefined;
    },

    compactHydrationSucceeded(
      state,
      action: PayloadAction<{
        sessionId: string;
        compactId: string;
        entry: PiRpcHydratableActivityEntry;
      }>,
    ) {
      const { sessionId: sid, compactId, entry: hydratedEntry } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const entry = findCompactEntry(session, compactId);
      if (!entry) return;
      entry.hydrateStatus = "loaded";
      entry.hydrateError = undefined;
      entry.hydratedEntry = hydratedEntry;
    },

    compactHydrationFailed(
      state,
      action: PayloadAction<{ sessionId: string; compactId: string; error: string }>,
    ) {
      const { sessionId: sid, compactId, error } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const entry = findCompactEntry(session, compactId);
      if (!entry) return;
      entry.hydrateStatus = "error";
      entry.hydrateError = error;
    },

    clearActivity(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].activityLog = [];
      state.sessions[sid].error = null;
    },

    clearError(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (state.sessions[sid]) {
        state.sessions[sid].error = null;
      }
    },

    sessionRemoved(state, action: PayloadAction<string>) {
      const sid = action.payload;
      delete state.sessions[sid];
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
  thinkingEnded,
  compactionStarted,
  compactionEnded,
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
  questionAnswered,
  userInputSent,
  initialPromptSent,
  activityLoaded,
  compactHydrationStarted,
  compactHydrationSucceeded,
  compactHydrationFailed,
  clearActivity,
  clearError,
  sessionRemoved,
} = piRpcSlice.actions;
