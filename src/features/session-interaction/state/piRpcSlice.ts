import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import { receiveResponseMeasurement, endResponseMeasurement } from "./piResponseMeasurementState";
import type { PiRpcDiffPayload } from "../../../types/piRpcDiff";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import type { PiSessionStatusSnapshot } from "../../../shared/piSessionStatus";
import { finalizeAssistantMessage } from "../../../lib/piRpcAssistantMessage";
import { sanitizePiDiagnostic } from "../../../lib/piDiagnostic";
import { applyPiRpcStatusSnapshot } from "../../../store/slices/piRpcStatusSnapshot";
import {
  compactionStatusLabel,
  measureExactResultBytes,
  measureReadResultSize,
  restoreHydrateRefsFromDurableActivity,
  toolInputPath,
  trimAndCompactActivity,
} from "../../../shared/piRpcActivityLog";

// ── Types ──

import type { PiRpcHydratableActivityEntry, PiRpcActivityEntry } from "../../../shared/piActivity";
export type { PiRpcHydratableActivityEntry, PiRpcActivityEntry } from "../../../shared/piActivity";

interface PiThinkingCapabilitiesState {
  model: string | null;
  levels: string[];
  status: "loading" | "ready" | "unavailable";
  warning: string | null;
  fetchedAt: number | null;
}

export type PiRpcSessionState = {
  sessionId: string;
  isConnected: boolean;
  /** Transient Resume configuration barrier; never persisted or cleared by RPC snapshots. */
  isRestoringSession?: boolean;
  isRunning: boolean;
  status: PiSessionStatusSnapshot["status"];
  currentModel?: string | null;
  currentThinkingLevel?: string | null;
  thinkingCapabilities?: PiThinkingCapabilitiesState | null;
  contextPct?: number;
  turnCount?: number;
  sessionCost?: number;
  activityLog: PiRpcActivityEntry[];
  /** Monotonic across history reloads/clears so stale inspection pins never alias. */
  nextTraceId?: number;
  activeQuestion: { id: string; method: string; params: unknown } | null;
  error: string | null;
  lastAssistantOutcomeKey?: string;
  activeSessionPath?: string | null;
  responseMeasurement?: PiResponseObservation;
  /** Live-only phase facts; history and transcript clearing never reconstruct these. */
  liveResponse?: {
    phase: "unknown" | "waiting" | "streaming" | "settling" | "paused";
    tools: Record<string, "executing" | "completed">;
    compacting: boolean;
  };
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
  currentModel: null,
  currentThinkingLevel: null,
  thinkingCapabilities: null,
  contextPct: 0,
  turnCount: 0,
  sessionCost: 0,
  activityLog: [],
  activeQuestion: null,
  error: null,
  activeSessionPath: null,
});

const initialState: PiRpcState = {
  sessions: {},
};

// ── Helpers ──

const STREAMING_TOOL_ARGS_PREVIEW_CHARS = 8_000;
const STREAMING_TOOL_OUTPUT_PREVIEW_CHARS = 8_000;

function identifyMessage(
  session: PiRpcSessionState,
  entry: PiRpcActivityEntry,
): PiRpcActivityEntry {
  if (entry.type !== "text" && entry.type !== "thinking" && entry.type !== "compact") return entry;
  if (entry.traceId) return entry;
  const sequence = session.nextTraceId ?? 0;
  session.nextTraceId = sequence + 1;
  return { ...entry, traceId: `entry-${sequence}` };
}

function addActivity(session: PiRpcSessionState, entry: PiRpcActivityEntry): void {
  session.activityLog.push(identifyMessage(session, entry));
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
    responseMeasurementReceived: receiveResponseMeasurement,
    sessionConnecting(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) {
        state.sessions[sid] = createInitialSessionState(sid);
      }
      state.sessions[sid].status = "connecting";
      state.sessions[sid].liveResponse = undefined;
      state.sessions[sid].responseMeasurement = undefined;
    },

    sessionStatusSnapshotUpdated(
      state,
      action: PayloadAction<
        { sessionId: string } & Partial<Omit<PiSessionStatusSnapshot, "status">>
      >,
    ) {
      const { sessionId: sid, ...snapshot } = action.payload;
      state.sessions[sid] ??= createInitialSessionState(sid);
      applyPiRpcStatusSnapshot(state.sessions[sid], snapshot);
    },

    sessionRestorationStarted(state, action: PayloadAction<string>) {
      if (state.sessions[action.payload]) state.sessions[action.payload].isRestoringSession = true;
    },
    sessionRestorationCompleted(state, action: PayloadAction<string>) {
      if (state.sessions[action.payload]) state.sessions[action.payload].isRestoringSession = false;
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
      state.sessions[sid].liveResponse = undefined;
      state.sessions[sid].responseMeasurement = undefined;
      state.sessions[sid].isConnected = false;
      state.sessions[sid].status = state.sessions[sid].error ? "error" : "disconnected";
      state.sessions[sid].isRunning = false;
      state.sessions[sid].thinkingCapabilities = null;
      addActivity(state.sessions[sid], { type: "status", status: "disconnected", ts: Date.now() });
    },

    sessionError(
      state,
      action: PayloadAction<{ sessionId: string; message: string; quiet?: boolean }>,
    ) {
      const { sessionId: sid, quiet } = action.payload;
      const message = sanitizePiDiagnostic(action.payload.message);
      if (!state.sessions[sid]) return;
      const duplicate =
        state.sessions[sid].error?.replace(/^Error:\s*/i, "") ===
        message.replace(/^Error:\s*/i, "");
      state.sessions[sid].liveResponse = undefined;
      endResponseMeasurement(state.sessions[sid]);
      state.sessions[sid].status = "error";
      state.sessions[sid].error = message;
      state.sessions[sid].isRunning = false;
      if (!quiet && !duplicate) {
        addActivity(state.sessions[sid], {
          type: "status",
          status: `error: ${message}`,
          ts: Date.now(),
        });
      }
    },

    sessionDiagnostic(
      state,
      action: PayloadAction<{ sessionId: string; message: string; affectsOutcome?: boolean }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      if (!session) return;
      const { affectsOutcome } = action.payload;
      const message = sanitizePiDiagnostic(action.payload.message);
      const duplicate =
        affectsOutcome &&
        session.error?.replace(/^Error:\s*/i, "") === message.replace(/^Error:\s*/i, "");
      if (affectsOutcome) session.error = message;
      if (!duplicate)
        addActivity(session, { type: "status", status: `error: ${message}`, ts: Date.now() });
    },

    turnRunning(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      if (!state.sessions[sid].isRunning) {
        state.sessions[sid].liveResponse = { phase: "unknown", tools: {}, compacting: false };
        state.sessions[sid].error = null;
        state.sessions[sid].lastAssistantOutcomeKey = undefined;
        state.sessions[sid].activeQuestion = null;
      }
      state.sessions[sid].liveResponse ??= { phase: "unknown", tools: {}, compacting: false };
      state.sessions[sid].isRunning = true;
      state.sessions[sid].status = "running";
    },

    responsePhaseChanged(
      state,
      action: PayloadAction<{
        sessionId: string;
        phase: "started" | "output" | "ended" | "paused";
      }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      const live = session?.liveResponse;
      if (!session?.isRunning || !live) return;
      if (action.payload.phase === "started") {
        // Duplicate starts must not turn inter-chunk silence into a new wait.
        if (!live.compacting && live.phase !== "streaming") live.phase = "waiting";
      } else if (action.payload.phase !== "ended" || live.phase !== "paused") {
        live.phase =
          action.payload.phase === "ended"
            ? "settling"
            : action.payload.phase === "output"
              ? "streaming"
              : "paused";
      }
    },

    turnIdle(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      endResponseMeasurement(state.sessions[sid]);
      state.sessions[sid].liveResponse = undefined;
      state.sessions[sid].isRunning = false;
      state.sessions[sid].status = state.sessions[sid].error ? "error" : "idle";
    },

    turnAborted(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      endResponseMeasurement(state.sessions[sid]);
      state.sessions[sid].liveResponse = undefined;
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
      if (session.isRunning && session.liveResponse) session.liveResponse.phase = "streaming";
      // Accumulate into last text entry instead of creating per-delta entries
      const log = session.activityLog;
      const lastEntry = log.length > 0 ? log[log.length - 1] : null;
      if (
        lastEntry &&
        lastEntry.type === "text" &&
        !lastEntry.assistantMessage?.finalized &&
        !lastEntry.hydrateRef
      ) {
        lastEntry.delta += delta;
      } else {
        addActivity(session, {
          type: "text",
          delta,
          ts: Date.now(),
          assistantMessage: { finalized: false },
        });
      }
    },

    thinkingReceived(state, action: PayloadAction<{ sessionId: string; delta: string }>) {
      const { sessionId: sid, delta } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      if (session.isRunning && session.liveResponse) session.liveResponse.phase = "streaming";
      // Accumulate into last incomplete thinking entry instead of creating per-delta entries
      const log = session.activityLog;
      const lastEntry = log.length > 0 ? log[log.length - 1] : null;
      if (
        lastEntry &&
        lastEntry.type === "thinking" &&
        !lastEntry.complete &&
        !lastEntry.assistantMessage?.finalized &&
        !lastEntry.hydrateRef
      ) {
        lastEntry.delta += delta;
      } else {
        addActivity(session, {
          type: "thinking",
          delta,
          ts: Date.now(),
          assistantMessage: { finalized: false },
        });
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

    messageFinalized(
      state,
      action: PayloadAction<{
        sessionId: string;
        text?: string;
        thinking?: string;
        appendIfMissing?: boolean;
        messageId?: string;
        failure?: string | null;
        outcomeKey?: string;
      }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      if (!session) return;
      const { outcomeKey, failure } = action.payload;
      if (outcomeKey && outcomeKey === session.lastAssistantOutcomeKey) return;
      if (session.isRunning && session.liveResponse && session.liveResponse.phase !== "paused") {
        session.liveResponse.phase = "settling";
      }
      const duplicateDiagnostic =
        !session.lastAssistantOutcomeKey &&
        failure &&
        session.error?.replace(/^Error:\s*/i, "") === failure.replace(/^Error:\s*/i, "");
      if (outcomeKey) session.lastAssistantOutcomeKey = outcomeKey;
      session.activityLog = finalizeAssistantMessage(
        session.activityLog,
        action.payload,
        Date.now(),
      ).map((entry) => identifyMessage(session, entry));
      if (failure !== undefined) {
        session.error = failure;
        if (!session.isRunning) session.status = failure ? "error" : "idle";
        if (failure && !duplicateDiagnostic)
          addActivity(session, { type: "status", status: `error: ${failure}`, ts: Date.now() });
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
      if (state.sessions[sid].liveResponse) state.sessions[sid].liveResponse.phase = "streaming";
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
        const startedAt = Date.now();
        addActivity(state.sessions[sid], {
          type: "tool-call-streaming",
          id,
          name: name || "",
          partialArgs: previewInput,
          ts: startedAt,
          startedAt,
        });
      }
    },

    toolOutputUpdated(
      state,
      action: PayloadAction<{
        sessionId: string;
        toolUseId: string;
        content: string;
        toolName?: string;
        emptyPartial?: boolean;
        originOnly?: boolean;
        origin?: ToolLogOrigin;
      }>,
    ) {
      const {
        sessionId: sid,
        toolUseId,
        content,
        toolName,
        emptyPartial,
        originOnly,
      } = action.payload;
      let origin = action.payload.origin;
      const session = state.sessions[sid];
      if (!session || !session.isRunning) return;
      if (session.liveResponse && session.liveResponse.tools[toolUseId] !== "completed") {
        session.liveResponse.tools[toolUseId] = "executing";
      }
      for (let i = session.activityLog.length - 1; i >= 0; i--) {
        const entry = session.activityLog[i];
        if (
          ((entry.type === "tool-use" || entry.type === "tool-call-streaming") &&
            entry.id === toolUseId) ||
          (entry.type === "compact" &&
            entry.originalType === "tool-use" &&
            entry.toolUseId === toolUseId)
        ) {
          if (origin) entry.origin = origin;
          else origin = entry.origin;
          break;
        }
      }
      const previewContent =
        content.length > STREAMING_TOOL_OUTPUT_PREVIEW_CHARS
          ? `${content.slice(0, STREAMING_TOOL_OUTPUT_PREVIEW_CHARS)}…`
          : content;
      let existing: Extract<PiRpcActivityEntry, { type: "tool-output-streaming" }> | null = null;
      for (let i = session.activityLog.length - 1; i >= 0; i--) {
        const entry = session.activityLog[i];
        if (entry.type === "tool-output-streaming" && entry.toolUseId === toolUseId) {
          existing = entry;
          break;
        }
      }
      if (origin && originOnly) {
        if (existing) existing.origin = origin;
        return;
      }
      if (existing) {
        if (emptyPartial) {
          existing.sessionContent = existing.sessionContent ?? existing.content;
        } else {
          delete existing.sessionContent;
        }
        existing.content = previewContent;
        if (origin) existing.origin = origin;
        existing.toolName = toolName ?? existing.toolName;
        existing.ts = Date.now();
      } else {
        const startedAt = Date.now();
        addActivity(session, {
          type: "tool-output-streaming",
          ...(origin ? { origin } : {}),
          toolUseId,
          ...(toolName ? { toolName } : {}),
          content: previewContent,
          ...(emptyPartial ? { sessionContent: "" } : {}),
          ts: startedAt,
          startedAt,
        });
      }
    },

    statusReceived(
      state,
      action: PayloadAction<{ sessionId: string; status: string; running?: boolean }>,
    ) {
      const { sessionId: sid, status, running } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      if (running !== undefined) {
        session.isRunning = running;
        session.status = running ? "running" : session.status;
      }
      addActivity(session, { type: "status", status, ts: Date.now() });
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
      const live = state.sessions[sid].liveResponse;
      if (live && live.tools[id] !== "completed") live.tools[id] = "executing";
      // Remove all streaming entries — full tool-use replaces them. Preserve the
      // matching call's first pending timestamp across that representation change.
      const slog = state.sessions[sid].activityLog;
      let startedAt: number | undefined;
      for (let i = slog.length - 1; i >= 0; i--) {
        const entry = slog[i];
        if (entry.type === "tool-call-streaming") {
          if (entry.id === id) startedAt = entry.startedAt ?? entry.ts;
          slog.splice(i, 1);
        }
      }
      const ts = Date.now();
      addActivity(state.sessions[sid], {
        type: "tool-use",
        id: id,
        name,
        input,
        ts,
        startedAt: startedAt ?? ts,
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
        origin?: ToolLogOrigin;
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
        origin,
      } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const live = session.liveResponse;
      if (session.isRunning && live?.tools[toolUseId] === "executing") {
        live.tools[toolUseId] = "completed";
        if (live.phase !== "paused" && !Object.values(live.tools).includes("executing")) {
          live.phase = "waiting";
        }
      }
      for (let i = session.activityLog.length - 1; i >= 0; i--) {
        const entry = session.activityLog[i];
        if (entry.type === "tool-output-streaming" && entry.toolUseId === toolUseId) {
          session.activityLog.splice(i, 1);
        }
      }
      const matchingToolUse = [...session.activityLog]
        .reverse()
        .find(
          (entry): entry is Extract<PiRpcActivityEntry, { type: "tool-use" }> =>
            entry.type === "tool-use" && entry.id === toolUseId,
        );
      if (matchingToolUse && origin) matchingToolUse.origin = origin;
      const resolvedToolName = toolName ?? matchingToolUse?.name;
      const resolvedFilePath = filePath ?? toolInputPath(matchingToolUse?.input);
      const omitReadContent = resolvedToolName === "read" && Boolean(resolvedFilePath) && !isError;
      const readSize = omitReadContent ? measureReadResultSize(content) : null;
      const exactResultBytes =
        resolvedToolName?.toLowerCase() === "read" ? null : measureExactResultBytes(content);
      const completionTs = Date.now();
      const startedAt = matchingToolUse?.startedAt ?? matchingToolUse?.ts;
      const durationMs =
        typeof startedAt === "number" && Number.isFinite(startedAt) && completionTs >= startedAt
          ? completionTs - startedAt
          : null;
      addActivity(session, {
        type: "tool-result",
        ...((origin ?? matchingToolUse?.origin)
          ? { origin: origin ?? matchingToolUse?.origin }
          : {}),
        toolUseId,
        content: omitReadContent ? "" : content,
        isError,
        ts: completionTs,
        ...(resolvedToolName ? { toolName: resolvedToolName } : {}),
        ...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
        ...(diffRecordId ? { diffRecordId } : {}),
        ...(diffPayload && !diffRecordId ? { diffPayload } : {}),
        ...(exactResultBytes !== null ? { exactResultBytes } : {}),
        ...(readSize ? { resultMeta: readSize.label, readSize } : {}),
        ...(durationMs !== null ? { durationMs } : {}),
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
      session.liveResponse ??= { phase: "unknown", tools: {}, compacting: false };
      session.liveResponse.compacting = true;
      session.liveResponse.phase = "paused";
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
      if (session.liveResponse) session.liveResponse.compacting = false;

      if (errorMessage) {
        session.error = errorMessage;
        // Compaction failure is diagnostic until Pi's authoritative settlement.
        session.status = session.isRunning ? "running" : "error";
        addActivity(session, { type: "status", status: `error: ${errorMessage}`, ts: Date.now() });
        return;
      }

      if (aborted) {
        session.liveResponse = undefined;
        session.status = "idle";
        session.isRunning = false;
        addActivity(session, {
          type: "status",
          status: reason === "manual" ? "Compaction cancelled" : "Auto-compaction cancelled",
          ts: Date.now(),
        });
        return;
      }

      session.status = "running";
      session.isRunning = true;
      addActivity(session, {
        type: "status",
        status: willRetry
          ? "Compaction complete; retrying..."
          : "Compaction complete; awaiting Pi settlement",
        ts: Date.now(),
      });
    },

    sessionPathUpdated(
      state,
      action: PayloadAction<{ sessionId: string; sessionPath: string | null }>,
    ) {
      const { sessionId: sid, sessionPath } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      if (
        session.activeSessionPath &&
        session.activeSessionPath !== sessionPath &&
        session.responseMeasurement?.measurement.callStatistics?.sessionPath !== sessionPath
      )
        session.responseMeasurement = undefined;
      session.activeSessionPath = sessionPath;
    },

    activityLoaded(
      state,
      action: PayloadAction<{
        sessionId: string;
        entries: PiRpcActivityEntry[];
        sessionPath?: string | null;
      }>,
    ) {
      const { sessionId: sid, entries, sessionPath } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].activityLog = trimAndCompactActivity(
        entries.map((entry) => {
          if (entry.type === "text" || entry.type === "thinking" || entry.type === "compact") {
            return identifyMessage(state.sessions[sid], {
              ...entry,
              traceId: undefined,
              ...(entry.type !== "compact" ? { assistantMessage: { finalized: true } } : {}),
            });
          }
          return entry;
        }),
      );
      state.sessions[sid].error = null;
      if (sessionPath) state.sessions[sid].activeSessionPath = sessionPath;
    },

    activityHydrateRefsRestored(
      state,
      action: PayloadAction<{
        sessionId: string;
        entries: PiRpcActivityEntry[];
        sessionPath?: string | null;
      }>,
    ) {
      const { sessionId: sid, entries, sessionPath } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      session.activityLog = restoreHydrateRefsFromDurableActivity(session.activityLog, entries);
      if (sessionPath) session.activeSessionPath = sessionPath;
    },

    compactHydrationStarted(
      state,
      action: PayloadAction<{ sessionId: string; compactId: string }>,
    ) {
      const { sessionId: sid, compactId } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const entry = findCompactEntry(session, compactId);
      if (!entry || entry.hydrateStatus === "loaded") return;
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
      if (!entry || entry.hydrateStatus !== "loading") return;
      entry.hydrateStatus = "loaded";
      entry.hydrateError = undefined;
      entry.hydratedEntry = hydratedEntry;
    },

    compactHydrationReleased(
      state,
      action: PayloadAction<{ sessionId: string; compactId: string }>,
    ) {
      const { sessionId: sid, compactId } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const entry = findCompactEntry(session, compactId);
      if (!entry) return;
      entry.hydrateStatus = undefined;
      entry.hydrateError = undefined;
      entry.hydratedEntry = undefined;
    },

    compactHydrationFailed(
      state,
      action: PayloadAction<{ sessionId: string; compactId: string; error: string }>,
    ) {
      const { sessionId: sid, compactId, error } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      const entry = findCompactEntry(session, compactId);
      if (!entry || entry.hydrateStatus !== "loading") return;
      entry.hydrateStatus = "error";
      entry.hydrateError = error;
    },

    thinkingCapabilitiesRequested(
      state,
      action: PayloadAction<{ sessionId: string; model: string | null }>,
    ) {
      const { sessionId: sid, model } = action.payload;
      if (!state.sessions[sid]) return;
      state.sessions[sid].thinkingCapabilities = {
        model,
        levels: [],
        status: "loading",
        warning: null,
        fetchedAt: null,
      };
    },

    thinkingCapabilitiesReceived(
      state,
      action: PayloadAction<{ sessionId: string; model: string | null; levels: string[] }>,
    ) {
      const { sessionId: sid, model, levels } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      if (model !== null && (session.currentModel ?? null) !== model) return;
      session.thinkingCapabilities = {
        model: model ?? session.currentModel ?? null,
        levels,
        status: "ready",
        warning: null,
        fetchedAt: Date.now(),
      };
    },

    thinkingCapabilitiesUnavailable(
      state,
      action: PayloadAction<{ sessionId: string; model: string | null; warning: string }>,
    ) {
      const { sessionId: sid, model, warning } = action.payload;
      const session = state.sessions[sid];
      if (!session) return;
      if (model !== null && (session.currentModel ?? null) !== model) return;
      session.thinkingCapabilities = {
        model: model ?? session.currentModel ?? null,
        levels: [],
        status: "unavailable",
        warning,
        fetchedAt: Date.now(),
      };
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
  responseMeasurementReceived,
  sessionStatusSnapshotUpdated,
  sessionConnecting,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  sessionDiagnostic,
  turnRunning,
  responsePhaseChanged,
  turnIdle,
  turnAborted,
  textReceived,
  thinkingReceived,
  thinkingEnded,
  messageFinalized,
  compactionStarted,
  compactionEnded,
  toolCallUpdate,
  toolOutputUpdated,
  statusReceived,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
  questionAnswered,
  userInputSent,
  initialPromptSent,
  sessionPathUpdated,
  activityLoaded,
  activityHydrateRefsRestored,
  compactHydrationStarted,
  compactHydrationSucceeded,
  compactHydrationReleased,
  compactHydrationFailed,
  thinkingCapabilitiesRequested,
  thinkingCapabilitiesReceived,
  thinkingCapabilitiesUnavailable,
  clearActivity,
  clearError,
  sessionRemoved,
} = piRpcSlice.actions;
