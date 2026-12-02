import { assistantOutcome, sanitizePiDiagnostic } from "../../../lib/piDiagnostic";
import { parseToolLogOrigin } from "../../../shared/toolLogOrigin";
import { parseInferredReads } from "../../../shared/inferredReads";
import type { PiRpcDiffPayload } from "../../../types/piRpcDiff";
import type {
  PiRpcCompactionEndPayload,
  PiRpcCompactionStartPayload,
  PiRpcDonePayload,
  PiRpcAgentEndPayload,
  PiRpcToolOutputUpdatePayload,
  PiRpcProgressPayload,
  PiRpcErrorPayload,
  PiRpcFileEditedPayload,
  PiRpcFileEditingPayload,
  PiRpcMessageEndPayload,
  PiRpcQuestionPayload,
  PiRpcResponsePayload,
  PiRpcStatusPayload,
  PiRpcTextPayload,
  PiRpcToolCallUpdatePayload,
  PiRpcToolResultPayload,
  PiRpcToolUsePayload,
  PiRpcWorkspaceCommandsPayload,
} from "../../../types/piRpc";
import { rememberToolInfo, takeToolInfo } from "../domain/toolMetadata";
import {
  compactionLabel,
  piRpcDiffRecordSessionId,
  resolvePiRpcCockpitSessionId,
  shouldHandlePiRpcSessionEvent,
} from "../domain/routing";
import { handlePiRpcResponse, isTerminalPiRpcResponseFailure } from "./response";
import type { SessionEventContext, SessionRoutingState } from "./contracts";

function finalMessageTextParts(message: unknown): {
  text?: string;
  thinking?: string;
  messageId?: string;
} | null {
  const payload = message as { id?: unknown; role?: unknown; content?: unknown } | null;
  if (payload?.role !== "assistant") return null;
  const content = payload.content;
  if (!Array.isArray(content)) return null;
  const text = content
    .filter((block): block is { type?: unknown; text?: unknown } =>
      Boolean(block && typeof block === "object"),
    )
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text as string)
    .join("");
  const thinking = content
    .filter((block): block is { type?: unknown; text?: unknown; thinking?: unknown } =>
      Boolean(block && typeof block === "object"),
    )
    .filter((block) => block.type === "thinking")
    .map((block) =>
      typeof block.text === "string"
        ? block.text
        : typeof block.thinking === "string"
          ? block.thinking
          : "",
    )
    .join("");
  return {
    text,
    thinking,
    ...(typeof payload.id === "string" && payload.id ? { messageId: payload.id } : {}),
  };
}

// Classify before serialization: literal JSON and meaningful extra fields are not empty.
function isEmptyToolPartial(value: unknown): boolean {
  if (value == null || value === "") return true;
  if (typeof value !== "object" || Array.isArray(value)) return false;
  const content = (value as { content?: unknown }).content;
  return Object.keys(value).length === 1 && Array.isArray(content) && content.length === 0;
}

function stringifyToolPartial(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object" && value !== null) {
    const content = (value as { content?: unknown }).content;
    if (Array.isArray(content)) {
      const text = content
        .map((block) =>
          typeof block === "object" && block !== null
            ? ((block as { text?: unknown }).text ?? "")
            : "",
        )
        .filter((part): part is string => typeof part === "string" && part.length > 0)
        .join("\n");
      if (text) return text;
    }
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function createPiRpcEventRouter(
  deps: SessionEventContext & {
    isCancelled(): boolean;
    state: SessionRoutingState;
    runGitSync(phase: "start" | "turn-done"): void;
  },
) {
  const {
    sessionId,
    cockpitSessionId,
    takePromptPreview,
    facts,
    present,
    effects,
    clock,
    state,
    runGitSync,
  } = deps;

  const shouldHandle = (payloadSessionId: string) =>
    shouldHandlePiRpcSessionEvent({
      cancelled: deps.isCancelled(),
      payloadSessionId,
      activeSessionId: sessionId,
    });

  const resolveCockpitSessionId = (payloadCockpitSessionId?: number): number | null =>
    resolvePiRpcCockpitSessionId({ cockpitSessionId, payloadCockpitSessionId });

  const diffRecordIdForPath = (
    targetCockpitSessionId: number | null,
    toolCallId: string | undefined,
    path: string,
    diffPayload?: PiRpcDiffPayload,
  ): string =>
    effects.diffRecordId(
      piRpcDiffRecordSessionId(targetCockpitSessionId),
      toolCallId,
      path,
      diffPayload,
    );

  const markCockpitBusy = (note: string | null = null) => {
    if (cockpitSessionId === null) return;
    facts.agentBusy({ sessionId: cockpitSessionId, now: clock.now(), note });
  };

  const markCockpitIdle = () => {
    if (cockpitSessionId === null) return;
    facts.agentIdle({ sessionId: cockpitSessionId, now: clock.now() });
  };

  const clearCockpitSession = () => {
    if (cockpitSessionId === null) return;
    facts.harnessSessionEnded({ sessionId: cockpitSessionId });
    facts.cockpitSessionRemoved(cockpitSessionId);
    facts.diffRecordsClearedForSession(cockpitSessionId);
    state.seenFileEditedRecordIds.clear();
  };

  const ensureTurnRunning = () => {
    if (state.turnActive) return;
    state.turnActive = true;
    state.turnIdleSettled = false;
    facts.turnRunning(sessionId);
    const promptPreview = takePromptPreview();
    markCockpitBusy(promptPreview);
  };

  const acceptCompactionSequence = (sequence: number | undefined) => {
    if (sequence === undefined) return true; // Legacy transport: pair start/end only.
    if (!Number.isSafeInteger(sequence) || sequence < 0 || sequence <= state.lastCompactionSequence)
      return false;
    state.lastCompactionSequence = sequence;
    return true;
  };

  const resetCompactionUi = () => {
    state.compactionActive = false;
    state.compactionReason = null;
    present({ kind: "isCompacting", value: false });
    present({ kind: "compactionLabel", value: null });
  };

  const settleIdleNow = (payloadSessionId: string, aborted?: boolean) => {
    if (state.turnIdleSettled && !state.turnActive) return;
    state.turnActive = false;
    state.turnIdleSettled = true;
    if (aborted === true) facts.turnIdle(payloadSessionId, true);
    else facts.turnIdle(payloadSessionId);
    markCockpitIdle();
    effects.refreshSnapshot(payloadSessionId);
  };

  const settleTurnDone = (payloadSessionId: string, aborted?: boolean) => {
    resetCompactionUi();
    settleIdleNow(payloadSessionId, aborted);
  };

  return {
    handleStatus(payload: PiRpcStatusPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const { status, message } = payload;
      if (status === "connected") {
        state.usageDisconnected = false;
        if (state.turnActive) {
          effects.refreshSnapshot(payload.sessionId);
          return;
        }
        facts.sessionConnected(payload.sessionId);
        runGitSync("start");
        effects.refreshSnapshot(payload.sessionId);
      } else if (status === "disconnected") {
        state.usageIdentity = null;
        state.usageDisconnected = true;
        const wasActive = state.turnActive || !state.turnIdleSettled;
        state.turnActive = false;
        state.turnIdleSettled = true;
        resetCompactionUi();
        if (wasActive) runGitSync("turn-done");
        facts.sessionDisconnected(payload.sessionId);
        clearCockpitSession();
      } else if (status === "idle") {
        if (state.turnActive) {
          effects.refreshSnapshot(payload.sessionId);
          return;
        }
        settleIdleNow(payload.sessionId);
      } else if (message) {
        state.turnActive = false;
        state.turnIdleSettled = true;
        runGitSync("turn-done");
        facts.sessionError({ sessionId: payload.sessionId, message });
      }
    },

    handleText(payload: PiRpcTextPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      facts.textReceived({ sessionId: payload.sessionId, delta: payload.delta });
    },

    handleThinking(payload: PiRpcTextPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      facts.thinkingReceived({ sessionId: payload.sessionId, delta: payload.delta });
    },

    handleThinkingEnd(payload: { sessionId: string }) {
      if (!shouldHandle(payload.sessionId)) return;
      facts.thinkingEnded(payload.sessionId);
      effects.refreshStats(sessionId);
    },

    handleMessageEnd(payload: PiRpcMessageEndPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      facts.responsePhaseChanged({ sessionId: payload.sessionId, phase: "ended" });
      const finalParts = finalMessageTextParts(payload.data);
      const outcome = assistantOutcome(payload.data);
      if (finalParts || outcome) {
        facts.messageFinalized({
          sessionId: payload.sessionId,
          ...finalParts,
          ...outcome,
          appendIfMissing: true,
        });
      }
      effects.refreshStats(sessionId);
    },

    handleToolUse(payload: PiRpcToolUsePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      rememberToolInfo(state.toolInfoMap, payload);
      facts.toolUseStarted({
        sessionId: payload.sessionId,
        id: payload.id,
        name: payload.name,
        input: payload.input,
      });
    },

    handleToolCallUpdate(payload: PiRpcToolCallUpdatePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      rememberToolInfo(state.toolInfoMap, payload);
      facts.toolCallUpdate({
        sessionId: payload.sessionId,
        id: payload.id,
        name: payload.name,
        input: payload.input,
      });
    },

    handleAgentStart(payload: { sessionId: string; eventType?: "agent_start" | "turn_start" }) {
      if (!shouldHandle(payload.sessionId)) return;
      const newRun = !state.turnActive;
      ensureTurnRunning();
      if (newRun || payload.eventType === "turn_start") {
        facts.responsePhaseChanged({ sessionId: payload.sessionId, phase: "started" });
      }
      facts.statusReceived({
        sessionId: payload.sessionId,
        status: "Pi run started",
        running: true,
      });
    },

    handleAgentEnd(payload: PiRpcAgentEndPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      facts.responsePhaseChanged({
        sessionId: payload.sessionId,
        phase: payload.willRetry ? "paused" : "ended",
        ...(payload.willRetry ? { timingWait: true } : {}),
      });
      facts.statusReceived({
        sessionId: payload.sessionId,
        status: payload.willRetry
          ? "Pi low-level run ended; retrying"
          : "Pi low-level run ended; awaiting settlement",
        running: true,
      });
    },

    handleProgress(payload: PiRpcProgressPayload, receivedAt = clock.now()) {
      if (!shouldHandle(payload.sessionId)) return;
      if (payload.eventType === "connection_recovery") {
        facts.statusReceived({
          sessionId: payload.sessionId,
          status: sanitizePiDiagnostic(payload.message ?? "Connection recovery"),
        });
        return; // Native recovery notices never invent activity, errors or settlement.
      }
      if (payload.eventType === "thinking_level_changed") {
        effects.refreshSnapshot(payload.sessionId);
        return; // Configuration changes never establish liveness or UI intent.
      }
      if (payload.eventType === "response_measurement") {
        if (payload.measurement)
          facts.responseMeasurementReceived({
            sessionId: payload.sessionId,
            measurement: payload.measurement,
            receivedAt,
          });
        return; // Measurement is not a phase, liveness or settlement instruction.
      }
      const diagnosticOnly =
        payload.eventType === "extension_error" ||
        payload.eventType === "extension_ui_request" ||
        payload.eventType === "diagnostic" ||
        payload.eventType === "stderr_error";
      if (!diagnosticOnly) {
        ensureTurnRunning();
        facts.responsePhaseChanged({
          sessionId: payload.sessionId,
          phase:
            payload.eventType === "model_output_start"
              ? "output"
              : payload.eventType === "model_output_end"
                ? "ended"
                : "paused",
          ...(["auto_retry_start", "auto_retry_end", "summarization_retry_scheduled"].includes(
            payload.eventType ?? "",
          )
            ? { timingWait: true }
            : {}),
        });
      }
      if (payload.eventType === "model_output_start" || payload.eventType === "model_output_end")
        return;
      const parts = [sanitizePiDiagnostic(payload.message ?? payload.eventType ?? "Pi progress")];
      if (typeof payload.attempt === "number") {
        parts.push(
          typeof payload.maxAttempts === "number"
            ? `attempt ${payload.attempt}/${payload.maxAttempts}`
            : `attempt ${payload.attempt}`,
        );
      }
      if (typeof payload.delayMs === "number") parts.push(`delay ${payload.delayMs}ms`);
      if (diagnosticOnly || payload.eventType === "auto_retry_failed") {
        facts.sessionDiagnostic({
          sessionId: payload.sessionId,
          message: parts.join(" · "),
          affectsOutcome:
            payload.eventType === "auto_retry_failed" || payload.eventType === "stderr_error",
        });
      } else {
        facts.statusReceived({
          sessionId: payload.sessionId,
          status: parts.join(" · "),
          running: true,
        });
      }
    },

    handleQueueUpdate(payload: PiRpcProgressPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      // An emptied queue (for example after clear_queue) is not evidence of a running turn.
      if ((payload.steeringCount ?? 0) + (payload.followUpCount ?? 0) > 0) ensureTurnRunning();
      facts.queueUpdated({
        sessionId: payload.sessionId,
        steeringCount: payload.steeringCount ?? 0,
        followUpCount: payload.followUpCount ?? 0,
      });
      facts.statusReceived({
        sessionId: payload.sessionId,
        status: `Queue updated: ${payload.steeringCount ?? 0} steering, ${payload.followUpCount ?? 0} follow-up`,
        running: true,
      });
    },

    handleToolOutputUpdate(payload: PiRpcToolOutputUpdatePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      rememberToolInfo(state.toolInfoMap, {
        id: payload.toolUseId,
        name: payload.name ?? "tool",
        input: payload.input,
      });
      const partial = payload.partialResult as
        { details?: { pivanOrigin?: unknown; pivanOriginOnly?: boolean } } | undefined;
      const origin = parseToolLogOrigin(partial?.details?.pivanOrigin, payload.toolUseId);
      if (partial?.details?.pivanOriginOnly && !origin) return;
      facts.toolOutputUpdated({
        ...(origin ? { origin, originOnly: partial?.details?.pivanOriginOnly === true } : {}),
        sessionId: payload.sessionId,
        toolUseId: payload.toolUseId,
        toolName: payload.name,
        content: stringifyToolPartial(payload.partialResult),
        ...(isEmptyToolPartial(payload.partialResult) ? { emptyPartial: true } : {}),
      });
    },

    handleToolResult(payload: PiRpcToolResultPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const toolInfo = takeToolInfo(state.toolInfoMap, payload.toolUseId);
      const resultCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
      const diffRecordId =
        payload.diffPayload && resultCockpitSessionId !== null && toolInfo?.filePath
          ? diffRecordIdForPath(
              resultCockpitSessionId,
              payload.toolUseId,
              toolInfo.filePath,
              payload.diffPayload,
            )
          : undefined;
      const origin = parseToolLogOrigin(payload.origin, payload.toolUseId);
      const inferredReads = payload.isError ? undefined : parseInferredReads(payload.inferredReads);
      facts.toolUseEnded({
        ...(origin ? { origin } : {}),
        ...(inferredReads ? { inferredReads } : {}),
        sessionId: payload.sessionId,
        toolUseId: payload.toolUseId,
        content: payload.content,
        isError: Boolean(payload.isError),
        ...(payload.durationMs !== undefined ? { durationMs: payload.durationMs } : {}),
        toolName: toolInfo?.name,
        filePath: toolInfo?.filePath,
        diffRecordId,
        diffPayload: diffRecordId ? undefined : payload.diffPayload,
      });
      if (resultCockpitSessionId !== null && toolInfo) {
        void effects.processGuidedTaskCreationEvidence({
          sessionId: resultCockpitSessionId,
          rpcSessionId: payload.sessionId,
          toolName: toolInfo.name,
          toolInput: toolInfo.input,
          resultContent: payload.content,
          isError: Boolean(payload.isError),
        });
      }
      if (
        payload.diffPayload &&
        resultCockpitSessionId !== null &&
        toolInfo?.filePath &&
        diffRecordId &&
        !state.seenFileEditedRecordIds.has(diffRecordId)
      ) {
        effects.processPiRpcFileEdited({
          sessionId: resultCockpitSessionId,
          filePath: effects.canonicalPath(toolInfo.filePath),
          diffPayload: payload.diffPayload,
          rpcSessionId: payload.sessionId,
          toolCallId: payload.toolUseId,
          toolName: toolInfo.name,
        });
      }
      effects.refreshStats(sessionId);
    },

    handleFileEditing(payload: PiRpcFileEditingPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const targetCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
      if (targetCockpitSessionId === null) return;
      facts.fileEditing({ sessionId: targetCockpitSessionId, path: payload.filePath });
    },

    handleFileEdited(payload: PiRpcFileEditedPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const targetCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
      if (targetCockpitSessionId === null) return;
      const canonicalPath = effects.canonicalPath(payload.filePath);
      const diffRecordId = diffRecordIdForPath(
        targetCockpitSessionId,
        payload.toolUseId,
        canonicalPath,
        payload.diffPayload,
      );
      state.seenFileEditedRecordIds.add(diffRecordId);
      effects.processPiRpcFileEdited({
        sessionId: targetCockpitSessionId,
        filePath: canonicalPath,
        diffPayload: payload.diffPayload,
        rpcSessionId: payload.sessionId,
        toolCallId: payload.toolUseId,
        toolName: payload.name,
      });
    },

    handleQuestion(payload: PiRpcQuestionPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      facts.questionReceived({
        sessionId: payload.sessionId,
        id: payload.id,
        method: payload.method,
        title: payload.title,
        options: payload.options,
        message: payload.message,
      });
    },

    handleDone(payload: PiRpcDonePayload) {
      if (!shouldHandle(payload.sessionId) || (state.turnIdleSettled && !state.turnActive)) return;
      state.pendingKanbanCostRefresh = true;
      const wasActive = state.turnActive || !state.turnIdleSettled;
      settleTurnDone(payload.sessionId, payload.aborted);
      effects.refreshStats(payload.sessionId);
      if (wasActive) runGitSync("turn-done");
    },

    handleCompactionStart(payload: PiRpcCompactionStartPayload) {
      if (!shouldHandle(payload.sessionId) || state.usageDisconnected) return false;
      if (!acceptCompactionSequence(payload.recoverySequence) || state.compactionActive)
        return false;
      state.compactionReason = payload.reason;
      const label = compactionLabel(payload.reason);
      state.compactionActive = true;
      present({ kind: "compactionLabel", value: label });
      present({ kind: "isCompacting", value: true });
      ensureTurnRunning();
      facts.compactionStarted({ sessionId: payload.sessionId, reason: payload.reason });
      return true;
    },

    handleCompactionEnd(payload: PiRpcCompactionEndPayload) {
      // Pi can report exhausted overflow recovery without starting another
      // compaction. Its native sequence still gives this diagnostic identity.
      const standaloneFailure =
        !state.compactionActive &&
        payload.reason !== "manual" &&
        Boolean(payload.errorMessage) &&
        payload.recoverySequence !== undefined;
      if (
        !shouldHandle(payload.sessionId) ||
        state.usageDisconnected ||
        (!state.compactionActive && !standaloneFailure) ||
        (state.compactionReason !== null && state.compactionReason !== payload.reason)
      )
        return false;
      if (!acceptCompactionSequence(payload.recoverySequence)) return false;
      resetCompactionUi();
      const result = payload.result as { summary?: unknown } | null;
      const outcomeUnknown =
        !payload.aborted &&
        !payload.errorMessage &&
        (!result || typeof result.summary !== "string");
      facts.compactionEnded({
        sessionId: payload.sessionId,
        reason: payload.reason,
        aborted: payload.aborted,
        willRetry: payload.willRetry,
        errorMessage: payload.errorMessage ? sanitizePiDiagnostic(payload.errorMessage) : undefined,
        ...(outcomeUnknown ? { outcomeUnknown: true } : {}),
      });
      if (!payload.aborted && !payload.errorMessage && !outcomeUnknown) {
        // Persisted snapshots replace totals; duplicate end receipts never increment.
        state.contextUsageReads.after = effects.refreshSnapshot(payload.sessionId);
        state.contextUsageReads.latest = state.contextUsageReads.after;
        state.contextUsageReads.latestState = state.contextUsageReads.after;
      }
      // An operation ending (even cancellation) is not whole-run terminality.
      return true;
    },

    handleResponse(payload: PiRpcResponsePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const runActive = state.turnActive;
      const terminalFailure = isTerminalPiRpcResponseFailure(payload, runActive);
      handlePiRpcResponse({ payload, sessionId, facts, present, effects, runActive, state });
      if (
        payload.success === true &&
        ["new_session", "switch_session", "resume_session", "fork", "clone"].includes(
          payload.command,
        ) &&
        (payload.data as { cancelled?: boolean } | null)?.cancelled !== true
      ) {
        deps.compactionRequests?.clear();
        resetCompactionUi();
        state.turnActive = false;
        state.turnIdleSettled = true;
        markCockpitIdle();
      }
      if (terminalFailure) {
        state.turnActive = false;
        state.turnIdleSettled = true;
        resetCompactionUi();
        markCockpitIdle();
        runGitSync("turn-done");
        return;
      }
      if (payload.command !== "get_session_stats" || !state.pendingKanbanCostRefresh) {
        return;
      }
      state.pendingKanbanCostRefresh = false;
      const stats = payload.data as { cost?: number } | null;
      if (cockpitSessionId === null || typeof stats?.cost !== "number") return;
      void effects.persistKanbanSchedulerSessionCost({
        cockpitSessionId,
        rpcSessionId: payload.sessionId,
        cost: stats.cost,
      });
      void effects.persistGuidedCreatePlanningSessionCost({
        cockpitSessionId,
        rpcSessionId: payload.sessionId,
        cost: stats.cost,
      });
    },

    handleError(payload: PiRpcErrorPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      if (payload.isContextOverflow) {
        facts.sessionDiagnostic({
          sessionId: payload.sessionId,
          message: sanitizePiDiagnostic(payload.message),
        });
        const label = compactionLabel("overflow");
        present({ kind: "compactionLabel", value: label });
        present({ kind: "isCompacting", value: true });
        ensureTurnRunning();
        if (!state.compactionActive) {
          state.compactionActive = true;
          state.compactionReason = "overflow";
          facts.compactionStarted({ sessionId: payload.sessionId, reason: "overflow" });
        }
        return;
      }
      const wasActive = state.turnActive || !state.turnIdleSettled;
      state.turnActive = false;
      state.turnIdleSettled = true;
      resetCompactionUi();
      markCockpitIdle();
      if (wasActive) runGitSync("turn-done");
      facts.sessionError({
        sessionId: payload.sessionId,
        message: sanitizePiDiagnostic(payload.message),
      });
    },

    handleWorkspaceCommands(payload: PiRpcWorkspaceCommandsPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      present({ kind: "workspaceCommands", value: payload.commands ?? [] });
    },
  };
}
