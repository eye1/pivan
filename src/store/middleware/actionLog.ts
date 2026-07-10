import type { Middleware } from "@reduxjs/toolkit";
import { setPerformanceTraceWorkspaceRoot, tracePerformance } from "../../lib/performanceTrace";
import { appendStateLogLine } from "../../services/stateLog";
import { getPivanStorageItem } from "../../lib/pivanStorage";
import type { RootState } from "../store";

// Action log middleware — DEV MODE ONLY.
//
// Builds a JSONL entry per dispatched action:
//   { ts, appSessionId, type, payload, digest, duration_ms_since_prev }
//
// Writes to `<workspace>/.pivan-state-log/<date>.jsonl` via the Rust
// `append_state_log_line` Tauri command.
//
// Registered only when `import.meta.env.DEV === true`. In production builds
// this middleware is not in the dispatch chain at all.

/** Stable UUID generated once at app launch so log entries can be grouped. */
let appSessionId: string | null = null;

/** Local ISO 8601 timestamp with timezone offset, e.g. "2026-05-12T10:15:04+02:00".
 *  Uses local machine time (not UTC) so log entries match the operator's clock. */
function localISOString(now: number): string {
  const d = new Date(now);
  const pad = (n: number) => String(n).padStart(2, "0");
  const offset = -d.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const offsetH = pad(Math.floor(Math.abs(offset) / 60));
  const offsetM = pad(Math.abs(offset) % 60);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${offsetH}:${offsetM}`;
}

function getAppSessionId(): string {
  if (!appSessionId) {
    appSessionId = globalThis.crypto.randomUUID();
  }
  return appSessionId;
}

/** Workspace root path — set on first `workspace/loaded` action. */
let workspaceRoot: string | null = null;

/** Duration tracking: performance timestamp of the previous emitted log entry. */
let prevPerfTs = 0;

const TOOL_CALL_UPDATE_COALESCE_MS = 250;
const STREAM_TEXT_COALESCE_MS = 300;

type ActionLogEntry = {
  ts: string;
  appSessionId: string;
  type: string;
  payload: Record<string, unknown>;
  digest: Record<string, unknown>;
  duration_ms_since_prev: number;
};

type BufferedToolCallUpdate = {
  sessionId: string;
  id: string;
  name: string;
  inputLenStart: number;
  inputLenEnd: number;
  updateCount: number;
  firstNow: number;
  lastNow: number;
  digest: Record<string, unknown>;
  timeoutId: ReturnType<typeof setTimeout> | null;
};

type BufferedStreamText = {
  type: "piRpc/textReceived" | "piRpc/thinkingReceived";
  sessionId: string;
  deltaLenTotal: number;
  chunkCount: number;
  firstNow: number;
  lastNow: number;
  digest: Record<string, unknown>;
  timeoutId: ReturnType<typeof setTimeout> | null;
};

const bufferedToolCallUpdates = new Map<string, BufferedToolCallUpdate>();
const bufferedStreamText = new Map<string, BufferedStreamText>();

/** Per-slice digest functions, registered by slice. */
const sliceDigests = new Map<string, (state: unknown) => Record<string, unknown>>();

/** Register a slice's digest function for action log entries. */
export function registerSliceLogDigest(
  sliceName: string,
  digest: (state: unknown) => Record<string, unknown>,
) {
  sliceDigests.set(sliceName, digest);
}

/** Actions whose payload is too large or sensitive — logged as metadata only. */
const payloadSerializers = new Map<string, (payload: unknown) => Record<string, unknown>>();

/** Register a payload serializer for action type prefixes. */
function registerPayloadSerializer(
  typePrefix: string,
  serializer: (payload: unknown) => Record<string, unknown>,
) {
  payloadSerializers.set(typePrefix, serializer);
}

// Built-in serializers — redact high-volume workspace directory payloads

registerPayloadSerializer("workspace/directoryLoaded", (payload: unknown) => {
  const p = payload as { path?: string; entries?: unknown[] } | undefined;
  return { path: p?.path ?? "?", entryCount: Array.isArray(p?.entries) ? p!.entries!.length : 0 };
});

// ── Tab content stripper helper ──

function stripTabContent(tab: Record<string, unknown>): Record<string, unknown> {
  const { content, savedContent, ...rest } = tab;
  return {
    ...rest,
    contentLen: (content as string)?.length ?? 0,
    savedContentLen: (savedContent as string)?.length ?? 0,
  };
}

// ── git/gitDiffLoaded — full original + modified file content ──

registerPayloadSerializer("git/gitDiffLoaded", (payload: unknown) => {
  const p = payload as { path?: string; original?: string | null; modified?: string | null };
  return {
    path: p.path ?? "?",
    originalLen: p.original?.length ?? 0,
    modifiedLen: p.modified?.length ?? 0,
  };
});

// ── tabs/tabOpened — full OpenTab with content ──

registerPayloadSerializer("tabs/tabOpened", (payload: unknown) =>
  stripTabContent(payload as Record<string, unknown>),
);

// ── tabs/tabContentSaved — full file content on save ──

registerPayloadSerializer("tabs/tabContentSaved", (payload: unknown) => {
  const p = payload as { tabId?: string; content?: string };
  return { tabId: p.tabId ?? "?", contentLen: p.content?.length ?? 0 };
});

// ── tabs/tabEditorSnapshotCaptured — full inactive-buffer content ──

registerPayloadSerializer("tabs/tabEditorSnapshotCaptured", (payload: unknown) => {
  const p = payload as { tabId?: string; content?: string; viewState?: unknown };
  return {
    tabId: p.tabId ?? "?",
    contentLen: p.content?.length ?? 0,
    hasViewState: Boolean(p.viewState),
  };
});

// ── tabs/tabsRefreshedFromDisk — array of full OpenTab objects ──

registerPayloadSerializer("tabs/tabsRefreshedFromDisk", (payload: unknown) => {
  const tabs = payload as Record<string, unknown>[];
  return {
    tabCount: tabs.length,
    tabs: tabs.map(stripTabContent),
  };
});

// ── workspace/workspaceLoaded — full cockpit summary tree ──

registerPayloadSerializer("workspace/workspaceLoaded", (payload: unknown) => {
  const p = payload as { root?: string; epics?: unknown[]; repos?: unknown[] };
  return {
    root: p.root ?? "?",
    epicCount: p.epics?.length ?? 0,
    repoCount: p.repos?.length ?? 0,
  };
});

// ── workspace/summaryRefreshed — identical shape to workspaceLoaded ──

registerPayloadSerializer("workspace/summaryRefreshed", (payload: unknown) => {
  const p = payload as { root?: string; epics?: unknown[]; repos?: unknown[] };
  return {
    root: p.root ?? "?",
    epicCount: p.epics?.length ?? 0,
    repoCount: p.repos?.length ?? 0,
  };
});

// ── workspace/refreshSummary/fulfilled — thunk return-value action ──
// Same shape as workspaceLoaded / summaryRefreshed; missed in v1 because
// the thunk dispatches summaryRefreshed as a side-dispatch but ALSO returns
// WorkspaceSummary to Redux, which logs it as the fulfilled payload.

registerPayloadSerializer("workspace/refreshSummary/fulfilled", (payload: unknown) => {
  const p = payload as { root?: string; epics?: unknown[]; repos?: unknown[] };
  return {
    root: p.root ?? "?",
    epicCount: p.epics?.length ?? 0,
    repoCount: p.repos?.length ?? 0,
  };
});

// ── tabs/tabContentLoaded — full file content on open/refresh ──

registerPayloadSerializer("tabs/tabContentLoaded", (payload: unknown) => {
  const p = payload as { tabId?: string; content?: string };
  return { tabId: p.tabId ?? "?", contentLen: p.content?.length ?? 0 };
});

// ── sessions/cockpitContentLoaded — full checklist + trace markdown ──

registerPayloadSerializer("sessions/cockpitContentLoaded", (payload: unknown) => {
  const p = payload as {
    sessionId?: number;
    checklistPath?: string | null;
    checklistContent?: string;
    tracePath?: string | null;
    traceContent?: string | null;
  };
  return {
    sessionId: p.sessionId ?? "?",
    checklistPath: p.checklistPath ?? null,
    checklistLen: p.checklistContent?.length ?? 0,
    tracePath: p.tracePath ?? null,
    traceLen: p.traceContent?.length ?? 0,
  };
});

// ── harness/fileEdited — full before/after file content per agent edit ──

registerPayloadSerializer("harness/fileEdited", (payload: unknown) => {
  const p = payload as {
    sessionId?: number;
    filePaths?: string[];
    now?: number;
    diffPayload?: { before?: string; after?: string };
  };
  return {
    sessionId: p.sessionId ?? "?",
    fileCount: p.filePaths?.length ?? 0,
    filePaths: p.filePaths ?? [],
    hasDiff: p.diffPayload != null,
    beforeLen: p.diffPayload?.before?.length ?? 0,
    afterLen: p.diffPayload?.after?.length ?? 0,
  };
});

// ── piRpc/* — streaming/tool payloads can be cumulative or full-file content ──

registerPayloadSerializer("piRpc/textReceived", (payload: unknown) => {
  const p = payload as { sessionId?: string; delta?: string };
  return { sessionId: p.sessionId ?? "?", deltaLen: p.delta?.length ?? 0 };
});

registerPayloadSerializer("piRpc/thinkingReceived", (payload: unknown) => {
  const p = payload as { sessionId?: string; delta?: string };
  return { sessionId: p.sessionId ?? "?", deltaLen: p.delta?.length ?? 0 };
});

registerPayloadSerializer("piRpc/toolCallUpdate", (payload: unknown) => {
  const p = payload as { sessionId?: string; id?: string; name?: string; input?: string };
  return {
    sessionId: p.sessionId ?? "?",
    id: p.id ?? "?",
    name: p.name ?? "?",
    inputLen: p.input?.length ?? 0,
  };
});

function summarizePiToolInput(input: unknown): Record<string, unknown> {
  const p = input as Record<string, unknown> | undefined;
  const edits = Array.isArray(p?.edits) ? p.edits : undefined;
  return {
    path: (p?.path as string | undefined) ?? (p?.file_path as string | undefined) ?? null,
    commandLen: (p?.command as string | undefined)?.length ?? 0,
    contentLen: (p?.content as string | undefined)?.length ?? 0,
    editCount: edits?.length ?? (p?.oldText || p?.old_text ? 1 : 0),
  };
}

registerPayloadSerializer("piRpc/toolUseStarted", (payload: unknown) => {
  const p = payload as { sessionId?: string; id?: string; name?: string; input?: unknown };
  return {
    sessionId: p.sessionId ?? "?",
    id: p.id ?? "?",
    name: p.name ?? "?",
    input: summarizePiToolInput(p.input),
  };
});

registerPayloadSerializer("piRpc/toolUseEnded", (payload: unknown) => {
  const p = payload as {
    sessionId?: string;
    toolUseId?: string;
    content?: string;
    isError?: boolean;
    toolName?: string;
    filePath?: string;
    diffPayload?: { before?: string; after?: string; hunks?: unknown[] };
  };
  return {
    sessionId: p.sessionId ?? "?",
    toolUseId: p.toolUseId ?? "?",
    toolName: p.toolName ?? null,
    filePath: p.filePath ?? null,
    isError: Boolean(p.isError),
    contentLen: p.content?.length ?? 0,
    hasDiff: p.diffPayload != null,
    beforeLen: p.diffPayload?.before?.length ?? 0,
    afterLen: p.diffPayload?.after?.length ?? 0,
    hunkCount: p.diffPayload?.hunks?.length ?? 0,
  };
});

function summarizeRepoStatuses(payload: unknown): Record<string, unknown> {
  const repos = Array.isArray(payload) ? payload : [];
  return {
    repoCount: repos.length,
    repos: repos.map((repo) => {
      const p = repo as { repoRoot?: string; branch?: string; files?: unknown[] };
      return {
        repoRoot: p.repoRoot ?? "?",
        branch: p.branch ?? "?",
        fileCount: p.files?.length ?? 0,
      };
    }),
  };
}

registerPayloadSerializer("git/allReposGitStatusLoaded", summarizeRepoStatuses);
registerPayloadSerializer("git/allReposGitStatusRefreshed", summarizeRepoStatuses);

function estimatePayloadSize(payload: unknown): number {
  if (typeof payload === "string") return payload.length;
  try {
    return JSON.stringify(payload).length;
  } catch {
    return 0;
  }
}

function summarizeUnknownPayload(payload: unknown): Record<string, unknown> {
  if (payload === undefined || payload === null) return {};
  if (Array.isArray(payload)) {
    return {
      payloadType: "array",
      itemCount: payload.length,
      sizeEstimate: estimatePayloadSize(payload),
    };
  }
  if (typeof payload === "object") {
    const keys = Object.keys(payload as Record<string, unknown>);
    return {
      payloadType: "object",
      keys: keys.slice(0, 20),
      keyCount: keys.length,
      sizeEstimate: estimatePayloadSize(payload),
    };
  }
  return {
    payloadType: typeof payload,
    sizeEstimate: estimatePayloadSize(payload),
  };
}

function serializePayload(type: string, payload: unknown): Record<string, unknown> {
  for (const [prefix, serializer] of payloadSerializers) {
    if (type.startsWith(prefix)) {
      return serializer(payload);
    }
  }
  return summarizeUnknownPayload(payload);
}

function buildDigest(state: RootState): Record<string, unknown> {
  const digest: Record<string, unknown> = {};
  for (const [slice, fn] of sliceDigests) {
    const sliceState = (state as Record<string, unknown>)[slice];
    if (sliceState !== undefined) {
      Object.assign(digest, fn(sliceState));
    }
  }
  return digest;
}

// ── EXCLUDED_PATTERNS — skip noisy internal actions from the state log ──
//
// • `harness/refreshTouchedFiles` — high-frequency file-watcher coalescer thunk.
//   Dispatched on every `refreshTouchedFiles` invocation; its payload is a flat
//   file list already visible in the preceding surface-level action. Skipping it
//   eliminates ~70% of log entries during active agent sessions.
//
// • `harness/process` — internal Pi RPC cockpit thunk lifecycle actions
//   (pending/fulfilled/rejected) that carry no debugging insight beyond the
//   surface-level actions (taskActivated, fileEdited, etc.) already provide.
const EXCLUDED_PATTERNS: string[] = [
  "harness/refreshTouchedFiles",
  "harness/process",
  "tabs/tabContentDirtied",
];

function shouldSkip(actionType: string): boolean {
  return EXCLUDED_PATTERNS.some((p) => actionType.startsWith(p));
}

function toolCallBufferKey(sessionId: string, id: string): string {
  return `${sessionId}::${id}`;
}

function streamTextBufferKey(type: BufferedStreamText["type"], sessionId: string): string {
  return `${type}::${sessionId}`;
}

function clearBufferedTimeout(timeoutId: ReturnType<typeof setTimeout> | null) {
  if (timeoutId !== null) {
    clearTimeout(timeoutId);
  }
}

function isActionLogForcedOn(): boolean {
  return getPivanStorageItem("state-log") === "force-on";
}

async function flushLogLine(line: string) {
  if (!workspaceRoot) return; // Buffer not yet ready — workspace/loaded hasn't fired
  try {
    await appendStateLogLine({
      workspaceRoot,
      line,
      force: isActionLogForcedOn(),
    });
  } catch {
    // Never break dispatch on log failure.
  }
}

function emitLogEntry(
  type: string,
  payload: Record<string, unknown>,
  digest: Record<string, unknown>,
  now = Date.now(),
  perfNow = performance.now(),
) {
  const entry: ActionLogEntry = {
    ts: localISOString(now),
    appSessionId: getAppSessionId(),
    type,
    payload,
    digest,
    duration_ms_since_prev: prevPerfTs > 0 ? Math.round(perfNow - prevPerfTs) : 0,
  };
  prevPerfTs = perfNow;
  void flushLogLine(JSON.stringify(entry));
}

function flushBufferedToolCallUpdate(key: string, perfNow = performance.now()) {
  const buffered = bufferedToolCallUpdates.get(key);
  if (!buffered) return;
  clearBufferedTimeout(buffered.timeoutId);
  bufferedToolCallUpdates.delete(key);
  emitLogEntry(
    "piRpc/toolCallUpdate",
    {
      sessionId: buffered.sessionId,
      id: buffered.id,
      name: buffered.name,
      inputLenStart: buffered.inputLenStart,
      inputLenEnd: buffered.inputLenEnd,
      updateCount: buffered.updateCount,
      windowMs: Math.max(0, buffered.lastNow - buffered.firstNow),
    },
    buffered.digest,
    buffered.lastNow,
    perfNow,
  );
}

function flushBufferedStreamText(key: string, perfNow = performance.now()) {
  const buffered = bufferedStreamText.get(key);
  if (!buffered) return;
  clearBufferedTimeout(buffered.timeoutId);
  bufferedStreamText.delete(key);
  emitLogEntry(
    buffered.type,
    {
      sessionId: buffered.sessionId,
      deltaLenTotal: buffered.deltaLenTotal,
      chunkCount: buffered.chunkCount,
      windowMs: Math.max(0, buffered.lastNow - buffered.firstNow),
    },
    buffered.digest,
    buffered.lastNow,
    perfNow,
  );
}

function queueBufferedToolCallUpdate(
  payload: unknown,
  digest: Record<string, unknown>,
  now = Date.now(),
) {
  const p = payload as { sessionId?: string; id?: string; name?: string; input?: string };
  const sessionId = p.sessionId ?? "?";
  const id = p.id ?? "?";
  const key = toolCallBufferKey(sessionId, id);
  const inputLen = p.input?.length ?? 0;
  const existing = bufferedToolCallUpdates.get(key);

  if (existing) {
    existing.name = p.name || existing.name;
    existing.inputLenEnd = inputLen;
    existing.updateCount += 1;
    existing.lastNow = now;
    existing.digest = digest;
    clearBufferedTimeout(existing.timeoutId);
    existing.timeoutId = setTimeout(
      () => flushBufferedToolCallUpdate(key),
      TOOL_CALL_UPDATE_COALESCE_MS,
    );
    return;
  }

  bufferedToolCallUpdates.set(key, {
    sessionId,
    id,
    name: p.name ?? "",
    inputLenStart: inputLen,
    inputLenEnd: inputLen,
    updateCount: 1,
    firstNow: now,
    lastNow: now,
    digest,
    timeoutId: setTimeout(() => flushBufferedToolCallUpdate(key), TOOL_CALL_UPDATE_COALESCE_MS),
  });
}

function queueBufferedStreamText(
  type: BufferedStreamText["type"],
  payload: unknown,
  digest: Record<string, unknown>,
  now = Date.now(),
) {
  const p = payload as { sessionId?: string; delta?: string };
  const sessionId = p.sessionId ?? "?";
  const key = streamTextBufferKey(type, sessionId);
  const deltaLen = p.delta?.length ?? 0;
  const existing = bufferedStreamText.get(key);

  if (existing) {
    existing.deltaLenTotal += deltaLen;
    existing.chunkCount += 1;
    existing.lastNow = now;
    existing.digest = digest;
    clearBufferedTimeout(existing.timeoutId);
    existing.timeoutId = setTimeout(() => flushBufferedStreamText(key), STREAM_TEXT_COALESCE_MS);
    return;
  }

  bufferedStreamText.set(key, {
    type,
    sessionId,
    deltaLenTotal: deltaLen,
    chunkCount: 1,
    firstNow: now,
    lastNow: now,
    digest,
    timeoutId: setTimeout(() => flushBufferedStreamText(key), STREAM_TEXT_COALESCE_MS),
  });
}

function extractSessionId(payload: unknown): string | null {
  if (typeof payload === "string") return payload;
  if (
    payload &&
    typeof payload === "object" &&
    typeof (payload as { sessionId?: unknown }).sessionId === "string"
  ) {
    return (payload as { sessionId: string }).sessionId;
  }
  return null;
}

function flushRelatedBufferedEntries(
  actionType: string,
  payload: unknown,
  perfNow = performance.now(),
) {
  const sessionId = extractSessionId(payload);
  if (sessionId && actionType !== "piRpc/textReceived") {
    flushBufferedStreamText(streamTextBufferKey("piRpc/textReceived", sessionId), perfNow);
  }
  if (sessionId && actionType !== "piRpc/thinkingReceived") {
    flushBufferedStreamText(streamTextBufferKey("piRpc/thinkingReceived", sessionId), perfNow);
  }

  if (actionType === "piRpc/toolUseStarted") {
    const p = payload as { sessionId?: string; id?: string };
    flushBufferedToolCallUpdate(toolCallBufferKey(p.sessionId ?? "?", p.id ?? "?"), perfNow);
    return;
  }

  if (actionType === "piRpc/toolUseEnded") {
    const p = payload as { sessionId?: string; toolUseId?: string };
    flushBufferedToolCallUpdate(toolCallBufferKey(p.sessionId ?? "?", p.toolUseId ?? "?"), perfNow);
  }
}

export const actionLogMiddleware: Middleware<object, RootState> =
  (storeApi) => (next) => (action) => {
    const actionObj = action as { type: string; payload?: unknown };
    const perfNow = performance.now();

    const result = next(action);
    const reducerDurationMs = performance.now() - perfNow;
    if (reducerDurationMs >= 16) {
      tracePerformance("reduxSlowAction", {
        actionType: actionObj.type,
        reducerDurationMs: Math.round(reducerDurationMs),
      });
    }

    // After reducer runs, build and flush log entry.
    if (shouldSkip(actionObj.type)) return result;

    // Resolve workspace root lazily from Redux state — available after
    // the first workspace/loaded action.
    if (!workspaceRoot) {
      const state = storeApi.getState();
      workspaceRoot = state.workspace?.summary?.root ?? null;
      setPerformanceTraceWorkspaceRoot(workspaceRoot);
    }

    try {
      const digest = buildDigest(storeApi.getState());
      const now = Date.now();

      if (actionObj.type === "piRpc/toolCallUpdate") {
        queueBufferedToolCallUpdate(actionObj.payload, digest, now);
        return result;
      }

      if (actionObj.type === "piRpc/textReceived") {
        queueBufferedStreamText("piRpc/textReceived", actionObj.payload, digest, now);
        return result;
      }

      if (actionObj.type === "piRpc/thinkingReceived") {
        queueBufferedStreamText("piRpc/thinkingReceived", actionObj.payload, digest, now);
        return result;
      }

      flushRelatedBufferedEntries(actionObj.type, actionObj.payload, perfNow);
      emitLogEntry(
        actionObj.type,
        serializePayload(actionObj.type, actionObj.payload),
        digest,
        now,
        perfNow,
      );
    } catch {
      // Never throw from middleware.
    }

    return result;
  };
