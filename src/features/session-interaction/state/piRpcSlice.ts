import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import type { PiSessionTiming } from "../../../shared/piSessionTiming";
import {
  startSessionConnection,
  disconnectSession,
  recoverLiveFacts,
  replaceSessionPath,
  receiveSessionUsage,
  receiveSessionCompactionCount,
  receiveSessionUserMessageCount,
  receiveStatusSnapshot,
  sessionRestorationStarted as startSessionRestoration,
  sessionRestorationCompleted as completeSessionRestoration,
} from "./piSessionInitialization";
import { endResponseMeasurement } from "./piResponseMeasurementState";
import { receiveContextComposition, type ContextFacts } from "./piContextCompositionState";
import {
  requestToolBoundaryGuard,
  settleToolBoundaryGuard,
  type PiToolBoundaryGuardState,
} from "./piToolBoundaryGuardState";
import {
  observeTiming,
  observeRunStart,
  observeRunSettlement,
  observeQuestionStart,
  observeQuestionAnswer,
  receiveTimingMeasurement,
  recoverTimingBaseline,
} from "./piSessionTimingState";
import { recordToolExecution, completeToolExecution } from "./piToolExecutionState";
import {
  requestThinkingCapabilities,
  receiveThinkingCapabilities,
  thinkingCapabilitiesFailed,
  type PiThinkingCapabilitiesState,
} from "./piThinkingCapabilitiesState";
import type { PiRpcDiffPayload } from "../../../types/piRpcDiff";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import type { PiSessionStatusSnapshot } from "../../../shared/piSessionStatus";
import { isIdentifiableActivityMessage } from "../../../shared/aiActivityMessageIdentity";
import { finalizeAssistantMessage } from "../../../lib/piRpcAssistantMessage";
import { sanitizePiDiagnostic } from "../../../lib/piDiagnostic";
import {
  compactionStatusLabel,
  measureExactResultBytes,
  measureReadResultSize,
  normalizeToolDurationMs,
  restoreHydrateRefsFromDurableActivity,
  toolInputPath,
  trimAndCompactActivity,
} from "../../../shared/piRpcActivityLog";

// ── Types ──

import type { PiRpcHydratableActivityEntry, PiRpcActivityEntry } from "../../../shared/piActivity";
export type { PiRpcHydratableActivityEntry, PiRpcActivityEntry } from "../../../shared/piActivity";

export type PiRpcSessionState = ContextFacts & {
  sessionId: string;
  connectionGeneration?: number;
  toolBoundaryGuard?: PiToolBoundaryGuardState;
  isConnected: boolean;
  /** Transient Resume configuration barrier; never persisted or cleared by RPC snapshots. */
  isRestoringSession?: boolean;
  isRunning: boolean;
  /** Exact unacknowledged composer input; confirmed runtime activity supersedes optimism. */
  pendingInputId?: string;
  status: PiSessionStatusSnapshot["status"];
  currentModel?: string | null;
  contextWindow?: number | null;
  currentThinkingLevel?: string | null;
  thinkingCapabilities?: PiThinkingCapabilitiesState | null;
  contextPct?: number;
  turnCount?: number;
  sessionCost?: number | null;
  sessionUsage?: PiSessionStatusSnapshot["sessionUsage"];
  sessionCompactionCount?: number | null;
  sessionUserMessageCount?: number | null;
  activityLog: PiRpcActivityEntry[];
  /** Monotonic across history reloads/clears so stale inspection pins never alias. */
  nextTraceId?: number;
  activeQuestion: { id: string; method: string; params: unknown } | null;
  error: string | null;
  lastAssistantOutcomeKey?: string;
  activeSessionPath?: string | null;
  responseMeasurement?: PiResponseObservation;
  /** Transient current-connection totals; independent of activity retention and native storage. */
  sessionTiming?: PiSessionTiming;
  /** Live-only phase facts; history and transcript clearing never reconstruct these. */
  liveResponse?: {
    phase: "unknown" | "waiting" | "streaming" | "settling" | "paused";
    tools: Record<string, "executing" | "completed">;
    /** Confirmed execution receipts only; preparation/output timestamps stay in the transcript. */
    executions?: Record<string, import("../../../shared/piActivity").PiToolExecution>;
    compacting: boolean;
  };
};

/** @public */
export interface PiRpcState {
  sessions: Record<string, PiRpcSessionState>;
  connectionSequence?: number;
}

// ── Initial state ──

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
  if (!isIdentifiableActivityMessage(entry)) return entry;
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
    responseMeasurementReceived: receiveTimingMeasurement,
    recoveryTimingApplied: recoverTimingBaseline,
    sessionConnecting: startSessionConnection,

    toolBoundaryGuardRequested: requestToolBoundaryGuard,
    toolBoundaryGuardSettled: settleToolBoundaryGuard,

    sessionStatusSnapshotUpdated: receiveStatusSnapshot,
    contextCompositionReceived: receiveContextComposition,

    sessionUsageReceived: receiveSessionUsage,
    sessionCompactionCountReceived: receiveSessionCompactionCount,
    sessionUserMessageCountReceived: receiveSessionUserMessageCount,

    sessionRestorationStarted: startSessionRestoration,
    sessionRestorationCompleted: completeSessionRestoration,

    recoveryLiveFactsApplied: recoverLiveFacts,

    sessionConnected(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      if (!state.sessions[sid].isConnected) state.sessions[sid].sessionTiming = undefined;
      state.sessions[sid].isConnected = true;
      state.sessions[sid].status = "connected";
      observeTiming(state.sessions[sid]);
      addActivity(state.sessions[sid], { type: "status", status: "connected", ts: Date.now() });
    },

    sessionDisconnected(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      disconnectSession(state.sessions[sid]);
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
      state.sessions[sid].pendingInputId = undefined;
      state.sessions[sid].error = message;
      state.sessions[sid].isRunning = false;
      observeTiming(state.sessions[sid], null, Date.now(), { type: "discard" });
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

    promptSubmitted(state, action: PayloadAction<{ sessionId: string; requestId: string }>) {
      const session = state.sessions[action.payload.sessionId];
      if (!session || session.isRunning) return;
      session.pendingInputId = action.payload.requestId;
      session.isRunning = true;
      session.status = "running";
    },

    inputDispositionReceived(
      state,
      action: PayloadAction<{
        sessionId: string;
        requestId: string;
        disposition: "started" | "queued" | "handled";
      }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      if (!session || session.pendingInputId !== action.payload.requestId) return;
      session.pendingInputId = undefined;
      if (action.payload.disposition === "handled") {
        session.isRunning = false;
        session.status = session.error ? "error" : "idle";
      }
    },

    turnRunning(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      const newRun = !state.sessions[sid].isRunning || !state.sessions[sid].liveResponse;
      state.sessions[sid].pendingInputId = undefined;
      if (newRun) {
        state.sessions[sid].liveResponse = { phase: "unknown", tools: {}, compacting: false };
        state.sessions[sid].error = null;
        state.sessions[sid].lastAssistantOutcomeKey = undefined;
        state.sessions[sid].activeQuestion = null;
      }
      state.sessions[sid].liveResponse ??= { phase: "unknown", tools: {}, compacting: false };
      state.sessions[sid].isRunning = true;
      state.sessions[sid].status = "running";
      observeRunStart(state.sessions[sid], newRun);
    },

    responsePhaseChanged(
      state,
      action: PayloadAction<{
        sessionId: string;
        phase: "started" | "output" | "ended" | "paused";
        /** Explicit retry/backoff only; unknown progress must not invent waiting time. */
        timingWait?: boolean;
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
      if (action.payload.phase === "started") {
        if (session.sessionTiming?.modelPhase !== "stream") observeTiming(session, "wait");
      } else if (action.payload.phase === "ended") {
        // Duplicate low-level ends cannot displace an explicit retry/unknown pause.
        if (live.phase !== "paused") observeTiming(session, "wait");
      } else if (action.payload.phase === "paused") {
        observeTiming(session, action.payload.timingWait ? "wait" : null);
      }
      // Empty output-start metadata is not first visible/countable output.
    },

    turnIdle(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      const wasRunning = state.sessions[sid].isRunning;
      endResponseMeasurement(state.sessions[sid]);
      state.sessions[sid].liveResponse = undefined;
      state.sessions[sid].isRunning = false;
      state.sessions[sid].status = state.sessions[sid].error ? "error" : "idle";
      state.sessions[sid].pendingInputId = undefined;
      observeRunSettlement(state.sessions[sid], wasRunning);
    },

    turnAborted(state, action: PayloadAction<string>) {
      const sid = action.payload;
      if (!state.sessions[sid]) return;
      const wasRunning = state.sessions[sid].isRunning;
      endResponseMeasurement(state.sessions[sid]);
      state.sessions[sid].liveResponse = undefined;
      state.sessions[sid].isRunning = false;
      state.sessions[sid].status = "idle";
      state.sessions[sid].pendingInputId = undefined;
      observeRunSettlement(state.sessions[sid], wasRunning);
      if (wasRunning)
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
      if (session.isRunning && delta.length) observeTiming(session, "stream");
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
      if (session.isRunning && delta.length) observeTiming(session, "stream");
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
      if (input.length && state.sessions[sid].liveResponse?.tools[id] !== "completed")
        observeTiming(state.sessions[sid], "stream");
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
        session.pendingInputId = undefined;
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
      recordToolExecution(state.sessions[sid], id, name);
      observeTiming(state.sessions[sid]);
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
        durationMs?: number;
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
      const nativeDuration = normalizeToolDurationMs(action.payload.durationMs);
      const previous = session.activityLog.find(
        (entry) =>
          (entry.type === "tool-result" ||
            (entry.type === "compact" && entry.originalType === "tool-result")) &&
          entry.toolUseId === toolUseId,
      );
      if (previous && (previous.type === "tool-result" || previous.type === "compact")) {
        if (nativeDuration !== null && previous.durationBasis !== "native-execution") {
          previous.durationMs = nativeDuration;
          previous.durationBasis = "native-execution";
        }
        return; // One contribution per logical result, even after compaction.
      }
      const wasExecuting = Boolean(session.liveResponse?.executions?.[toolUseId]);
      completeToolExecution(session, toolUseId);
      if (wasExecuting) observeTiming(session, "wait");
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
      const observedDuration =
        typeof startedAt === "number" && Number.isFinite(startedAt) && completionTs >= startedAt
          ? normalizeToolDurationMs(completionTs - startedAt)
          : null;
      const durationMs = nativeDuration ?? observedDuration;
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
        ...(durationMs !== null
          ? { durationMs, durationBasis: nativeDuration !== null ? "native-execution" : "observed" }
          : {}),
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
      state.sessions[sid].liveResponse ??= { phase: "unknown", tools: {}, compacting: false };
      state.sessions[sid].liveResponse.phase = "paused";
      observeQuestionStart(state.sessions[sid], id);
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
      const { sessionId: sid, id } = action.payload;
      if (!state.sessions[sid]) return;
      const matched = state.sessions[sid].activeQuestion?.id === id;
      state.sessions[sid].activeQuestion = null;
      observeQuestionAnswer(state.sessions[sid], id, matched);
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
      observeTiming(session, "wait");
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
      observeTiming(session, "wait");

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
        observeTiming(session, null, Date.now(), { type: "start", questionId: null });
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
      replaceSessionPath(session, sessionPath);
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
      const retainedNative = new Map<string, number>();
      if (
        !sessionPath ||
        !state.sessions[sid].activeSessionPath ||
        sessionPath === state.sessions[sid].activeSessionPath
      ) {
        for (const prior of state.sessions[sid].activityLog) {
          if (
            (prior.type === "tool-result" ||
              (prior.type === "compact" && prior.originalType === "tool-result")) &&
            prior.toolUseId &&
            prior.durationBasis === "native-execution"
          ) {
            const duration = normalizeToolDurationMs(prior.durationMs);
            if (duration !== null) retainedNative.set(prior.toolUseId, duration);
          }
        }
      }
      state.sessions[sid].activityLog = trimAndCompactActivity(
        entries.map((entry) => {
          if (
            (entry.type === "tool-result" ||
              (entry.type === "compact" && entry.originalType === "tool-result")) &&
            entry.toolUseId &&
            (entry.durationBasis !== "native-execution" ||
              normalizeToolDurationMs(entry.durationMs) === null)
          ) {
            const durationMs = retainedNative.get(entry.toolUseId);
            if (durationMs !== undefined)
              return { ...entry, durationMs, durationBasis: "native-execution" as const };
          }
          if (isIdentifiableActivityMessage(entry)) {
            return identifyMessage(state.sessions[sid], {
              ...entry,
              traceId: undefined,
              ...(entry.type === "text" || entry.type === "thinking"
                ? { assistantMessage: { finalized: true } }
                : {}),
            });
          }
          return entry;
        }),
      );
      state.sessions[sid].error = null;
      if (sessionPath) replaceSessionPath(state.sessions[sid], sessionPath);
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
      if (sessionPath) replaceSessionPath(session, sessionPath);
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
      if (
        hydratedEntry.type === "tool-result" &&
        hydratedEntry.durationBasis === "native-execution" &&
        normalizeToolDurationMs(hydratedEntry.durationMs) !== null &&
        entry.durationBasis !== "native-execution"
      ) {
        entry.durationMs = hydratedEntry.durationMs;
        entry.durationBasis = "native-execution";
      }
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

    thinkingCapabilitiesRequested: requestThinkingCapabilities,
    thinkingCapabilitiesReceived: receiveThinkingCapabilities,
    thinkingCapabilitiesUnavailable: thinkingCapabilitiesFailed,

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
  contextCompositionReceived,
  sessionUsageReceived,
  sessionCompactionCountReceived,
  sessionUserMessageCountReceived,
  sessionConnecting,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  sessionDiagnostic,
  turnRunning,
  promptSubmitted,
  inputDispositionReceived,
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
