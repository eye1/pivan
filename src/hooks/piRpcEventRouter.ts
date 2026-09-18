import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { AppDispatch } from "../store/store";
import { assistantOutcome, sanitizePiDiagnostic } from "../lib/piDiagnostic";
import type { PiRpcDiffPayload } from "../types";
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
} from "../types/piRpc";
import {
  buildPiRpcDiffRecordId,
  canonicalizeDiffPath,
  diffPayloadIdentity,
} from "../lib/diffRecords";
import { rememberToolInfo, takeToolInfo, type PiRpcToolInfoMap } from "../lib/piRpcToolMetadata";
import { handlePiRpcResponse, isTerminalPiRpcResponseFailure } from "./piRpcResponseHandlers";
import { refreshPiRpcSessionSnapshot, refreshPiRpcStats } from "../services/piRpcRefresh";
import {
  compactionEnded,
  compactionStarted,
  messageFinalized,
  questionReceived,
  sessionConnected,
  sessionDisconnected,
  sessionError,
  sessionDiagnostic,
  textReceived,
  thinkingEnded,
  thinkingReceived,
  statusReceived,
  toolCallUpdate,
  toolOutputUpdated,
  toolUseEnded,
  toolUseStarted,
  turnIdle,
  turnRunning,
} from "../store/slices/piRpcSlice";
import {
  agentBusy,
  agentIdle,
  fileEditing,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import {
  processGuidedTaskCreationEvidence,
  processPiRpcFileEdited,
} from "../store/thunks/harnessThunks";
import { persistGuidedCreatePlanningSessionCost } from "../store/thunks/kanbanCostThunks";
import { persistKanbanSchedulerSessionCost } from "../store/thunks/kanbanThunks";
import type { PiRpcEventSetters } from "./usePiRpcEvents";
import {
  compactionLabel,
  piRpcDiffRecordSessionId,
  resolvePiRpcCockpitSessionId,
  shouldHandlePiRpcSessionEvent,
} from "./piRpcEventRouting";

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

interface PiRpcEventRouterState {
  turnActiveRef: MutableRefObject<boolean>;
  turnIdleSettledRef: MutableRefObject<boolean>;
  toolInfoMap: PiRpcToolInfoMap;
  seenFileEditedRecordIds: Set<string>;
  pendingKanbanCostRefreshRef: MutableRefObject<boolean>;
  getCompactionActive: () => boolean;
  setCompactionActive: (active: boolean) => void;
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

interface PiRpcEventRouterDeps {
  sessionId: string;
  cockpitSessionId: number | null;
  workspaceRoot?: string | null;
  isCancelled: () => boolean;
  pendingPromptPreviewRef: MutableRefObject<string | null>;
  dispatch: AppDispatch;
  setters: PiRpcEventSetters;
  state: PiRpcEventRouterState;
  runGitSync: (phase: "start" | "turn-done") => void;
  setRpcCommands: Dispatch<
    SetStateAction<Array<{ name: string; description: string; source: string }>>
  >;
  setWorkspaceCommands: Dispatch<
    SetStateAction<Array<{ name: string; description: string; source: string }>>
  >;
}

export function createPiRpcEventRouter(deps: PiRpcEventRouterDeps) {
  const {
    sessionId,
    cockpitSessionId,
    workspaceRoot,
    pendingPromptPreviewRef,
    dispatch,
    setters,
    state,
    runGitSync,
    setRpcCommands,
    setWorkspaceCommands,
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
    buildPiRpcDiffRecordId({
      sessionId: piRpcDiffRecordSessionId(targetCockpitSessionId),
      toolCallId,
      path: canonicalizeDiffPath(path, workspaceRoot),
      payloadIdentity: diffPayload ? diffPayloadIdentity(diffPayload) : undefined,
    });

  const markCockpitBusy = (note: string | null = null) => {
    if (cockpitSessionId === null) return;
    dispatch(agentBusy({ sessionId: cockpitSessionId, now: Date.now(), note }));
  };

  const markCockpitIdle = () => {
    if (cockpitSessionId === null) return;
    dispatch(agentIdle({ sessionId: cockpitSessionId, now: Date.now() }));
  };

  const clearCockpitSession = () => {
    if (cockpitSessionId === null) return;
    dispatch(harnessSessionEnded({ sessionId: cockpitSessionId }));
    dispatch(cockpitSessionRemoved(cockpitSessionId));
    dispatch(diffRecordsClearedForSession(cockpitSessionId));
    state.seenFileEditedRecordIds.clear();
  };

  const ensureTurnRunning = () => {
    if (state.turnActiveRef.current) return;
    state.turnActiveRef.current = true;
    state.turnIdleSettledRef.current = false;
    dispatch(turnRunning(sessionId));
    const promptPreview = pendingPromptPreviewRef.current;
    pendingPromptPreviewRef.current = null;
    markCockpitBusy(promptPreview);
  };

  const resetCompactionUi = () => {
    state.setCompactionActive(false);
    setters.setIsCompacting(false);
    setters.setCompactionLabel(null);
  };

  const settleIdleNow = (payloadSessionId: string) => {
    if (state.turnIdleSettledRef.current && !state.turnActiveRef.current) return;
    state.turnActiveRef.current = false;
    state.turnIdleSettledRef.current = true;
    dispatch(turnIdle(payloadSessionId));
    markCockpitIdle();
    refreshPiRpcSessionSnapshot(payloadSessionId);
  };

  const settleTurnDone = (payloadSessionId: string) => {
    resetCompactionUi();
    settleIdleNow(payloadSessionId);
  };

  return {
    handleStatus(payload: PiRpcStatusPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const { status, message } = payload;
      if (status === "connected") {
        if (state.turnActiveRef.current) {
          refreshPiRpcSessionSnapshot(payload.sessionId);
          return;
        }
        dispatch(sessionConnected(payload.sessionId));
        runGitSync("start");
        refreshPiRpcSessionSnapshot(payload.sessionId);
      } else if (status === "disconnected") {
        const wasActive = state.turnActiveRef.current || !state.turnIdleSettledRef.current;
        state.turnActiveRef.current = false;
        state.turnIdleSettledRef.current = true;
        resetCompactionUi();
        if (wasActive) runGitSync("turn-done");
        dispatch(sessionDisconnected(payload.sessionId));
        clearCockpitSession();
      } else if (status === "idle") {
        if (state.turnActiveRef.current) {
          refreshPiRpcSessionSnapshot(payload.sessionId);
          return;
        }
        settleIdleNow(payload.sessionId);
      } else if (message) {
        state.turnActiveRef.current = false;
        state.turnIdleSettledRef.current = true;
        runGitSync("turn-done");
        dispatch(sessionError({ sessionId: payload.sessionId, message }));
      }
    },

    handleText(payload: PiRpcTextPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      dispatch(textReceived({ sessionId: payload.sessionId, delta: payload.delta }));
    },

    handleThinking(payload: PiRpcTextPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      dispatch(thinkingReceived({ sessionId: payload.sessionId, delta: payload.delta }));
    },

    handleThinkingEnd(payload: { sessionId: string }) {
      if (!shouldHandle(payload.sessionId)) return;
      dispatch(thinkingEnded(payload.sessionId));
      refreshPiRpcStats(sessionId);
    },

    handleMessageEnd(payload: PiRpcMessageEndPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const finalParts = finalMessageTextParts(payload.data);
      const outcome = assistantOutcome(payload.data);
      if (finalParts || outcome) {
        dispatch(
          messageFinalized({
            sessionId: payload.sessionId,
            ...finalParts,
            ...outcome,
            appendIfMissing: true,
          }),
        );
      }
      refreshPiRpcStats(sessionId);
    },

    handleToolUse(payload: PiRpcToolUsePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      rememberToolInfo(state.toolInfoMap, payload);
      dispatch(
        toolUseStarted({
          sessionId: payload.sessionId,
          id: payload.id,
          name: payload.name,
          input: payload.input,
        }),
      );
    },

    handleToolCallUpdate(payload: PiRpcToolCallUpdatePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      rememberToolInfo(state.toolInfoMap, payload);
      dispatch(
        toolCallUpdate({
          sessionId: payload.sessionId,
          id: payload.id,
          name: payload.name,
          input: payload.input,
        }),
      );
    },

    handleAgentStart(payload: { sessionId: string }) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      dispatch(
        statusReceived({ sessionId: payload.sessionId, status: "Pi run started", running: true }),
      );
    },

    handleAgentEnd(payload: PiRpcAgentEndPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      dispatch(
        statusReceived({
          sessionId: payload.sessionId,
          status: payload.willRetry
            ? "Pi low-level run ended; retrying"
            : "Pi low-level run ended; awaiting settlement",
          running: true,
        }),
      );
    },

    handleProgress(payload: PiRpcProgressPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const diagnosticOnly =
        payload.eventType === "extension_error" ||
        payload.eventType === "extension_ui_request" ||
        payload.eventType === "diagnostic" ||
        payload.eventType === "stderr_error";
      if (!diagnosticOnly) ensureTurnRunning();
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
        dispatch(
          sessionDiagnostic({
            sessionId: payload.sessionId,
            message: parts.join(" · "),
            affectsOutcome:
              payload.eventType === "auto_retry_failed" || payload.eventType === "stderr_error",
          }),
        );
      } else {
        dispatch(
          statusReceived({
            sessionId: payload.sessionId,
            status: parts.join(" · "),
            running: true,
          }),
        );
      }
    },

    handleQueueUpdate(payload: PiRpcProgressPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      dispatch(
        statusReceived({
          sessionId: payload.sessionId,
          status: `Queue updated: ${payload.steeringCount ?? 0} steering, ${payload.followUpCount ?? 0} follow-up`,
          running: true,
        }),
      );
    },

    handleToolOutputUpdate(payload: PiRpcToolOutputUpdatePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      ensureTurnRunning();
      rememberToolInfo(state.toolInfoMap, {
        id: payload.toolUseId,
        name: payload.name ?? "tool",
        input: payload.input,
      });
      dispatch(
        toolOutputUpdated({
          sessionId: payload.sessionId,
          toolUseId: payload.toolUseId,
          toolName: payload.name,
          content: stringifyToolPartial(payload.partialResult),
          ...(isEmptyToolPartial(payload.partialResult) ? { emptyPartial: true } : {}),
        }),
      );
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
      dispatch(
        toolUseEnded({
          sessionId: payload.sessionId,
          toolUseId: payload.toolUseId,
          content: payload.content,
          isError: Boolean(payload.isError),
          toolName: toolInfo?.name,
          filePath: toolInfo?.filePath,
          diffRecordId,
          diffPayload: diffRecordId ? undefined : payload.diffPayload,
        }),
      );
      if (resultCockpitSessionId !== null && toolInfo) {
        void dispatch(
          processGuidedTaskCreationEvidence({
            sessionId: resultCockpitSessionId,
            rpcSessionId: payload.sessionId,
            toolName: toolInfo.name,
            toolInput: toolInfo.input,
            resultContent: payload.content,
            isError: Boolean(payload.isError),
          }),
        );
      }
      if (
        payload.diffPayload &&
        resultCockpitSessionId !== null &&
        toolInfo?.filePath &&
        diffRecordId &&
        !state.seenFileEditedRecordIds.has(diffRecordId)
      ) {
        dispatch(
          processPiRpcFileEdited({
            sessionId: resultCockpitSessionId,
            filePath: canonicalizeDiffPath(toolInfo.filePath, workspaceRoot),
            diffPayload: payload.diffPayload,
            rpcSessionId: payload.sessionId,
            toolCallId: payload.toolUseId,
            toolName: toolInfo.name,
          }),
        );
      }
      refreshPiRpcStats(sessionId);
    },

    handleFileEditing(payload: PiRpcFileEditingPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const targetCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
      if (targetCockpitSessionId === null) return;
      dispatch(fileEditing({ sessionId: targetCockpitSessionId, path: payload.filePath }));
    },

    handleFileEdited(payload: PiRpcFileEditedPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const targetCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
      if (targetCockpitSessionId === null) return;
      const canonicalPath = canonicalizeDiffPath(payload.filePath, workspaceRoot);
      const diffRecordId = diffRecordIdForPath(
        targetCockpitSessionId,
        payload.toolUseId,
        canonicalPath,
        payload.diffPayload,
      );
      state.seenFileEditedRecordIds.add(diffRecordId);
      dispatch(
        processPiRpcFileEdited({
          sessionId: targetCockpitSessionId,
          filePath: canonicalPath,
          diffPayload: payload.diffPayload,
          rpcSessionId: payload.sessionId,
          toolCallId: payload.toolUseId,
          toolName: payload.name,
        }),
      );
    },

    handleQuestion(payload: PiRpcQuestionPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      dispatch(
        questionReceived({
          sessionId: payload.sessionId,
          id: payload.id,
          method: payload.method,
          title: payload.title,
          options: payload.options,
          message: payload.message,
        }),
      );
    },

    handleDone(payload: PiRpcDonePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      state.pendingKanbanCostRefreshRef.current = true;
      const wasActive = state.turnActiveRef.current || !state.turnIdleSettledRef.current;
      settleTurnDone(payload.sessionId);
      refreshPiRpcStats(payload.sessionId);
      if (wasActive) runGitSync("turn-done");
    },

    handleCompactionStart(payload: PiRpcCompactionStartPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const label = compactionLabel(payload.reason);
      const wasCompacting = state.getCompactionActive();
      state.setCompactionActive(true);
      setters.setCompactionLabel(label);
      setters.setIsCompacting(true);
      ensureTurnRunning();
      if (!wasCompacting) {
        dispatch(compactionStarted({ sessionId: payload.sessionId, reason: payload.reason }));
      }
    },

    handleCompactionEnd(payload: PiRpcCompactionEndPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      state.setCompactionActive(false);
      setters.setIsCompacting(false);
      setters.setCompactionLabel(null);
      dispatch(
        compactionEnded({
          sessionId: payload.sessionId,
          reason: payload.reason,
          aborted: payload.aborted,
          willRetry: payload.willRetry,
          errorMessage: payload.errorMessage
            ? sanitizePiDiagnostic(payload.errorMessage)
            : undefined,
        }),
      );
      if (payload.aborted && !payload.willRetry) {
        state.turnActiveRef.current = false;
        state.turnIdleSettledRef.current = true;
        markCockpitIdle();
        runGitSync("turn-done");
      }
    },

    handleResponse(payload: PiRpcResponsePayload) {
      if (!shouldHandle(payload.sessionId)) return;
      const runActive = state.turnActiveRef.current;
      const terminalFailure = isTerminalPiRpcResponseFailure(payload, runActive);
      handlePiRpcResponse({ payload, sessionId, dispatch, setters, setRpcCommands, runActive });
      if (terminalFailure) {
        state.turnActiveRef.current = false;
        state.turnIdleSettledRef.current = true;
        resetCompactionUi();
        markCockpitIdle();
        runGitSync("turn-done");
        return;
      }
      if (payload.command !== "get_session_stats" || !state.pendingKanbanCostRefreshRef.current) {
        return;
      }
      state.pendingKanbanCostRefreshRef.current = false;
      const stats = payload.data as { cost?: number } | null;
      if (cockpitSessionId === null || typeof stats?.cost !== "number") return;
      void dispatch(
        persistKanbanSchedulerSessionCost({
          cockpitSessionId,
          rpcSessionId: payload.sessionId,
          cost: stats.cost,
        }),
      );
      void dispatch(
        persistGuidedCreatePlanningSessionCost({
          cockpitSessionId,
          rpcSessionId: payload.sessionId,
          cost: stats.cost,
        }),
      );
    },

    handleError(payload: PiRpcErrorPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      if (payload.isContextOverflow) {
        dispatch(
          sessionDiagnostic({
            sessionId: payload.sessionId,
            message: sanitizePiDiagnostic(payload.message),
          }),
        );
        const label = compactionLabel("overflow");
        setters.setCompactionLabel(label);
        setters.setIsCompacting(true);
        ensureTurnRunning();
        if (!state.getCompactionActive()) {
          state.setCompactionActive(true);
          dispatch(compactionStarted({ sessionId: payload.sessionId, reason: "overflow" }));
        }
        return;
      }
      const wasActive = state.turnActiveRef.current || !state.turnIdleSettledRef.current;
      state.turnActiveRef.current = false;
      state.turnIdleSettledRef.current = true;
      resetCompactionUi();
      markCockpitIdle();
      if (wasActive) runGitSync("turn-done");
      dispatch(
        sessionError({
          sessionId: payload.sessionId,
          message: sanitizePiDiagnostic(payload.message),
        }),
      );
    },

    handleWorkspaceCommands(payload: PiRpcWorkspaceCommandsPayload) {
      if (!shouldHandle(payload.sessionId)) return;
      setWorkspaceCommands(payload.commands ?? []);
    },
  };
}
