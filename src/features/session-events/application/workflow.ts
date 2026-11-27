import { createPiRpcEventRouter } from "./router";
import { piRpcResponseErrorMessage } from "./response";
import type { RecoveryEffectsFence } from "../../../shared/piRecovery";
import { guardJobObserver } from "../../../shared/schedulerObservations";
import {
  createSessionRoutingState,
  type SessionEventContext,
  type SessionEventMemory,
} from "./contracts";
import { TURN_DONE_GIT_SYNC_RETRY_DELAY_MS } from "../domain/routing";

type SessionEventRouter = ReturnType<typeof createPiRpcEventRouter>;
export type SessionEventSource = {
  [K in keyof SessionEventRouter]: (
    handler: (...args: Parameters<SessionEventRouter[K]>) => void,
    sessionId: string,
  ) => Promise<() => void>;
} & {
  handlePublicationAvailable(
    handler: (payload: { sessionId: string; available: boolean }) => void,
    sessionId: string,
  ): Promise<() => void>;
};
const QUIET_RUN_RECONCILE_AFTER_MS = 20_000;
const QUIET_RUN_RECONCILE_INTERVAL_MS = 15_000;
const QUIET_STATE_RESPONSE_TIMEOUT_MS = 15_000;
const QUIET_STATE_MAX_ATTEMPTS = 3;

/** One subscription lifetime. Disposal flushes accepted streams, then rejects late work. */
export function createSessionEventWorkflow(
  context: SessionEventContext,
  source: SessionEventSource,
  memory: SessionEventMemory,
  onResponseListenerReady: () => void,
  onListenerError: (error: unknown) => void,
  recover?: (isCurrent: () => boolean) => Promise<{
    running: boolean;
    compacting: boolean;
    questionPending: boolean;
    executingTools: string[];
    receiptFence: RecoveryEffectsFence;
    release: () => void;
  }>,
  receiptFence?: RecoveryEffectsFence,
) {
  const { sessionId: sid, cockpitSessionId: cockpitSid, clock, effects, facts } = context;
  const state = createSessionRoutingState(memory);
  const livenessObserver = guardJobObserver(context.observations?.liveness);
  livenessObserver?.active(false);
  const listeners: Array<() => void> = [];
  let cancelled = false;
  let delayedGitSyncRetry: unknown | null = null;
  let livenessInterval: unknown | null = null;
  let receiptInFlight = false;
  let receiptAttempts = 0;
  let receiptDirty = false;
  let receiptRetry: unknown | null = null;
  let receiptUnsupported = false;
  let attached = false;
  const reconcileReceipts = async () => {
    if (
      cancelled ||
      !attached ||
      receiptFence?.unavailable ||
      cockpitSid === null ||
      receiptInFlight ||
      receiptUnsupported ||
      receiptAttempts >= 30
    )
      return;
    receiptInFlight = true;
    receiptDirty = false;
    receiptAttempts += 1;
    let outstanding = false;
    try {
      const result = await effects.reconcileReceipts(cockpitSid, sid, receiptFence?.publications);
      receiptUnsupported = !result.capable;
      outstanding = result.outstanding;
      if (!cancelled && !receiptUnsupported) await effects.reconcileReady(sid, receiptFence?.ready);
    } catch {
      outstanding = true;
    } finally {
      receiptInFlight = false;
      if (!cancelled && !receiptUnsupported) {
        if (receiptAttempts >= 30 && (outstanding || receiptDirty)) {
          effects.receiptUnavailable(cockpitSid);
        } else if (outstanding || receiptDirty) {
          receiptRetry = clock.timeout(
            () => {
              receiptRetry = null;
              void reconcileReceipts();
            },
            receiptDirty ? 0 : 1_000,
          );
        }
      }
    }
  };
  const publicationHint = (available: boolean) => {
    if (cancelled || receiptFence?.unavailable || cockpitSid === null) return;
    if (!available) effects.receiptUnavailable(cockpitSid);
    receiptDirty = true;
    if (receiptInFlight) return; // One latched follow-up, not an event queue.
    receiptAttempts = 0;
    if (receiptRetry !== null) clock.clearTimeout(receiptRetry);
    receiptRetry = null;
    void reconcileReceipts();
  };
  let lastProgressAt = clock.now();
  let pendingProbe: { requestId: string; deadline: number; attempt: number | null } | null = null;
  let probeAttempt: number | null = null;
  let probeTimer: unknown | null = null;
  let probeAttempts = 0;
  let nextProbeAt = 0;
  let questionPending = false;
  const executingTools = new Set<string>();
  let compactSettlementPending = false;
  const clearProbe = () => {
    livenessObserver?.finish(probeAttempt, "cancelled");
    probeAttempt = null;
    pendingProbe = null;
    if (probeTimer !== null) clock.clearTimeout(probeTimer);
    probeTimer = null;
  };
  const rearmProbes = () => {
    clearProbe();
    probeAttempts = 0;
    nextProbeAt = 0;
  };
  const markProgress = () => {
    lastProgressAt = clock.now();
    compactSettlementPending = false;
    rearmProbes();
  };
  const resetRunSafety = () => {
    livenessObserver?.active(false);
    rearmProbes();
    questionPending = false;
    executingTools.clear();
    compactSettlementPending = false;
  };
  const failProbe = () => {
    livenessObserver?.finish(probeAttempt, "failure");
    probeAttempt = null;
    clearProbe();
    nextProbeAt = clock.now() + QUIET_RUN_RECONCILE_INTERVAL_MS;
    if (probeAttempts === QUIET_STATE_MAX_ATTEMPTS) {
      livenessObserver.active(false);
      facts.sessionDiagnostic({
        sessionId: sid,
        message:
          "Pi RPC state could not be confirmed after 3 checks. No work was replayed. If unresponsive, use Stop or Escape, then send a new message for manual recovery.",
      });
    }
  };
  const cleanupListeners = () => {
    listeners.splice(0).forEach((unlisten) => unlisten());
  };

  const probeInactivity = (manualCompaction = false) => {
    if (cancelled || !state.turnActive || pendingProbe || probeAttempts >= QUIET_STATE_MAX_ATTEMPTS)
      return;
    const now = clock.now();
    if (
      !manualCompaction &&
      (now - lastProgressAt < QUIET_RUN_RECONCILE_AFTER_MS || now < nextProbeAt)
    )
      return;
    probeAttempts += 1;
    if (!manualCompaction)
      facts.statusReceived({
        sessionId: sid,
        status:
          "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
        running: true,
      });
    livenessObserver?.active(true);
    probeAttempt = livenessObserver?.start() ?? null;
    try {
      const { requestId, sent } = effects.probeState(sid);
      const probe = {
        requestId,
        deadline: now + QUIET_STATE_RESPONSE_TIMEOUT_MS,
        attempt: probeAttempt,
      };
      pendingProbe = probe;
      probeTimer = clock.timeout(() => {
        probeTimer = null;
        if (!cancelled && pendingProbe === probe) failProbe();
      }, QUIET_STATE_RESPONSE_TIMEOUT_MS);
      void sent.catch(() => {
        if (!cancelled && pendingProbe === probe) failProbe();
      });
    } catch {
      failProbe();
    }
  };
  livenessInterval = clock.interval(() => probeInactivity(), QUIET_RUN_RECONCILE_INTERVAL_MS);

  const runGitSync = (phase: "start" | "turn-done") => {
    if (!effects.gitEnabled()) return;
    if (phase === "turn-done") {
      effects.flushGitSync(sid);
      if (delayedGitSyncRetry !== null) clock.clearTimeout(delayedGitSyncRetry);
      delayedGitSyncRetry = clock.timeout(() => {
        delayedGitSyncRetry = null;
        if (!cancelled) effects.flushGitSync(sid);
      }, TURN_DONE_GIT_SYNC_RETRY_DELAY_MS);
      return;
    }
    void effects
      .startGitSync()
      .then((message) => {
        if (!cancelled) effects.gitSucceeded(message);
      })
      .catch((error: unknown) => {
        if (!cancelled) effects.gitFailed(error);
      });
  };
  const router = createPiRpcEventRouter({
    ...context,
    state,
    isCancelled: () => cancelled,
    runGitSync,
  });

  type BufferedStreamUpdate =
    | { kind: "text"; sessionId: string; delta: string }
    | { kind: "thinking"; sessionId: string; delta: string }
    | { kind: "tool-call"; sessionId: string; id: string; name: string; input: string };
  const bufferedStreamUpdates: BufferedStreamUpdate[] = [];
  let streamKind: BufferedStreamUpdate["kind"] | null = null;
  let streamFrame: unknown | null = null;
  let streamTimer: unknown | null = null;
  let pendingMeasurement: {
    payload: Parameters<typeof router.handleProgress>[0];
    receivedAt: number;
  } | null = null;

  const clearScheduledStreamFlush = () => {
    if (streamFrame !== null) {
      clock.cancelFrame(streamFrame);
      streamFrame = null;
    }
    if (streamTimer !== null) {
      clock.clearTimeout(streamTimer);
      streamTimer = null;
    }
  };

  const flushBufferedStreams = () => {
    clearScheduledStreamFlush();
    const updates = bufferedStreamUpdates.splice(0, bufferedStreamUpdates.length);
    for (const update of updates) {
      if (update.kind === "text") {
        router.handleText({ sessionId: sid, delta: update.delta });
      } else if (update.kind === "thinking") {
        router.handleThinking({ sessionId: sid, delta: update.delta });
      } else {
        const { kind: _kind, ...payload } = update;
        router.handleToolCallUpdate(payload);
      }
    }
    if (pendingMeasurement) {
      const { payload, receivedAt } = pendingMeasurement;
      pendingMeasurement = null;
      router.handleProgress(payload, receivedAt);
    }
  };

  const scheduleBufferedStreamFlush = () => {
    if (streamFrame !== null || streamTimer !== null) return;
    if (clock.frame) {
      streamFrame = clock.frame(() => {
        streamFrame = null;
        flushBufferedStreams();
      });
      return;
    }
    streamTimer = clock.timeout(() => {
      streamTimer = null;
      flushBufferedStreams();
    }, 16);
  };

  const enqueueText = (payload: { sessionId: string; delta: string }) => {
    if (cancelled || payload.sessionId !== sid) return;
    if (streamKind !== "text" && payload.delta.length) {
      flushBufferedStreams();
      streamKind = "text";
      router.handleText(payload);
      return;
    }
    const last = bufferedStreamUpdates[bufferedStreamUpdates.length - 1];
    if (last?.kind === "text") {
      last.delta += payload.delta;
    } else {
      bufferedStreamUpdates.push({ kind: "text", ...payload });
    }
    scheduleBufferedStreamFlush();
  };

  const enqueueThinking = (payload: { sessionId: string; delta: string }) => {
    if (cancelled || payload.sessionId !== sid) return;
    if (streamKind !== "thinking" && payload.delta.length) {
      flushBufferedStreams();
      streamKind = "thinking";
      router.handleThinking(payload);
      return;
    }
    const last = bufferedStreamUpdates[bufferedStreamUpdates.length - 1];
    if (last?.kind === "thinking") {
      last.delta += payload.delta;
    } else {
      bufferedStreamUpdates.push({ kind: "thinking", ...payload });
    }
    scheduleBufferedStreamFlush();
  };

  const enqueueToolCallUpdate = (payload: {
    sessionId: string;
    id: string;
    name: string;
    input: string;
  }) => {
    if (cancelled || payload.sessionId !== sid) return;
    if (streamKind !== "tool-call" && payload.input.length) {
      flushBufferedStreams();
      streamKind = "tool-call";
      router.handleToolCallUpdate(payload);
      return;
    }
    const last = bufferedStreamUpdates[bufferedStreamUpdates.length - 1];
    if (last?.kind === "tool-call" && last.id === payload.id) {
      bufferedStreamUpdates[bufferedStreamUpdates.length - 1] = { kind: "tool-call", ...payload };
    } else {
      flushBufferedStreams();
      bufferedStreamUpdates.push({ kind: "tool-call", ...payload });
    }
    scheduleBufferedStreamFlush();
  };

  const livenessSnapshot = (data: unknown): "active" | "inactive" | "unknown" => {
    if (!data || typeof data !== "object" || Array.isArray(data)) return "unknown";
    const snapshot = data as Record<string, unknown>;
    if (
      typeof snapshot.isStreaming !== "boolean" ||
      typeof snapshot.isCompacting !== "boolean" ||
      typeof snapshot.pendingMessageCount !== "number" ||
      !Number.isSafeInteger(snapshot.pendingMessageCount) ||
      snapshot.pendingMessageCount < 0
    )
      return "unknown";
    return snapshot.isStreaming || snapshot.isCompacting || snapshot.pendingMessageCount > 0
      ? "active"
      : "inactive";
  };

  const handleCompactionEnd = (payload: Parameters<typeof router.handleCompactionEnd>[0]) => {
    if (!router.handleCompactionEnd(payload)) return;
    markProgress();
    compactSettlementPending = !payload.willRetry;
    if (payload.reason === "manual") {
      context.compactionRequests?.outcomeReceived();
      if (!payload.willRetry && !questionPending && executingTools.size === 0)
        probeInactivity(true);
    }
  };

  const handleResponseWithLiveness = (payload: Parameters<typeof router.handleResponse>[0]) => {
    if (payload.command === "compact") {
      if (state.usageDisconnected || typeof payload.success !== "boolean") return;
      const receipt = context.compactionRequests?.takeResponse(payload.responseId);
      if (receipt === "pending") {
        // Response-only compatibility: a matching request may finish its own
        // operation, never independently observed newer/automatic work.
        if (!state.turnActive) router.handleCompactionStart({ sessionId: sid, reason: "manual" });
        if (state.compactionReason === "manual")
          handleCompactionEnd({
            sessionId: sid,
            reason: "manual",
            result: payload.success === true ? payload.data : undefined,
            errorMessage:
              payload.success === false ? piRpcResponseErrorMessage(payload) : undefined,
          });
      }
      return;
    }
    const probe = pendingProbe;
    // Ordinary/stale metadata still projects normally, but never owns quiet time or settlement.
    router.handleResponse(payload);
    if (!state.turnActive) {
      resetRunSafety();
      return;
    }
    if (!probe || payload.command !== "get_state" || payload.responseId !== probe.requestId) return;
    const snapshot = livenessSnapshot(payload.data);
    if (clock.now() >= probe.deadline || payload.success !== true || snapshot === "unknown") {
      failProbe();
      return;
    }
    livenessObserver?.finish(probe.attempt, "success");
    probeAttempt = null;
    clearProbe();
    if (
      snapshot === "active" ||
      questionPending ||
      executingTools.size > 0 ||
      state.compactionActive
    ) {
      rearmProbes();
      lastProgressAt = clock.now();
      return;
    }
    if (!compactSettlementPending) {
      facts.statusReceived({
        sessionId: payload.sessionId,
        status:
          "Pi RPC state reports no active stream or pending messages; reconciling missed settlement.",
        running: true,
      });
    }
    router.handleDone({ sessionId: payload.sessionId });
    resetRunSafety();
  };

  // Transport registration is an outbound capability. The workflow owns order,
  // progress and stream boundaries; no subscription can publish after disposal.
  const register = async <T extends { sessionId: string }>(
    subscribe: (handler: (payload: T) => void, sessionId: string) => Promise<() => void>,
    handle: (payload: T) => void,
    options: { buffered?: boolean; response?: boolean; activity?: boolean } = {},
  ) => {
    if (cancelled) return;
    const unlisten = await subscribe((payload) => {
      if (cancelled || payload.sessionId !== sid) return;
      if (!options.response && options.activity !== false) markProgress();
      if (!options.buffered) {
        flushBufferedStreams();
        streamKind = null;
      }
      const wasActive = state.turnActive;
      handle(payload);
      livenessObserver?.active(state.turnActive);
      if (wasActive && !state.turnActive) {
        context.compactionRequests?.clear();
        resetRunSafety();
      }
    }, sid);
    if (cancelled) unlisten();
    else listeners.push(unlisten);
  };

  const setupListeners = async () => {
    await register(source.handleResponse, handleResponseWithLiveness, { response: true });
    if (cancelled) return;
    onResponseListenerReady();
    await register(
      source.handleStatus,
      (payload) => {
        if (payload.status === "disconnected") context.compactionRequests?.clear();
        router.handleStatus(payload);
      },
      { activity: false },
    );
    await register(source.handleText, enqueueText, { buffered: true });
    await register(source.handleThinking, enqueueThinking, { buffered: true });
    await register(source.handleThinkingEnd, router.handleThinkingEnd);
    await register(source.handleMessageEnd, router.handleMessageEnd);
    await register(source.handleToolUse, (payload) => {
      executingTools.add(payload.id);
      router.handleToolUse(payload);
    });
    await register(source.handleToolCallUpdate, enqueueToolCallUpdate, { buffered: true });
    await register(source.handleToolResult, (payload) => {
      executingTools.delete(payload.toolUseId);
      router.handleToolResult(payload);
    });
    await register(source.handleFileEditing, router.handleFileEditing);
    await register(source.handleFileEdited, router.handleFileEdited);
    await register(source.handleQuestion, (payload) => {
      questionPending = true;
      router.handleQuestion(payload);
    });
    await register(source.handleDone, (payload) => {
      context.compactionRequests?.clear();
      router.handleDone(payload);
    });
    await register(source.handleAgentStart, router.handleAgentStart);
    await register(source.handleAgentEnd, router.handleAgentEnd);
    await register(source.handleToolOutputUpdate, (payload) => {
      executingTools.add(payload.toolUseId);
      router.handleToolOutputUpdate(payload);
    });
    await register(source.handleQueueUpdate, router.handleQueueUpdate);
    await register(
      source.handleProgress,
      (payload) => {
        if (!["response_measurement", "connection_recovery"].includes(payload.eventType ?? ""))
          markProgress();
        if (payload.eventType === "ui_prompt_start") questionPending = true;
        if (payload.eventType === "ui_prompt_end") questionPending = false;
        if (
          payload.eventType === "response_measurement" &&
          payload.measurement?.phase === "streaming"
        ) {
          // Latest-only within the existing stream frame; retain receipt calibration,
          // including the last burst packet before silence. Boundaries flush immediately.
          pendingMeasurement = { payload, receivedAt: clock.now() };
          scheduleBufferedStreamFlush();
        } else {
          flushBufferedStreams();
          router.handleProgress(payload);
        }
      },
      { buffered: true, activity: false },
    );
    await register(
      source.handleCompactionStart,
      (payload) => {
        if (router.handleCompactionStart(payload)) markProgress();
      },
      { activity: false },
    );
    await register(source.handleCompactionEnd, handleCompactionEnd, { activity: false });
    await register(source.handleError, (payload) => {
      if (!payload.isContextOverflow) context.compactionRequests?.clear();
      router.handleError(payload);
    });
    await register(source.handleWorkspaceCommands, router.handleWorkspaceCommands, {
      activity: false,
    });
    // Availability is a separate hint, never Pi activity, settlement or reset replay.
    await register(
      source.handlePublicationAvailable,
      (payload) => publicationHint(payload.available),
      {
        activity: false,
      },
    );
    if (cancelled) {
      cleanupListeners();
      return;
    }
    if (recover) {
      const recovered = await recover(() => !cancelled);
      if (cancelled) return;
      receiptFence = recovered.receiptFence;
      state.turnActive = recovered.running;
      state.compactionActive = recovered.compacting;
      state.compactionReason = null; // Recovery snapshot does not identify manual versus automatic.
      questionPending = recovered.questionPending;
      recovered.executingTools.forEach((id) => executingTools.add(id));
      recovered.release();
      attached = true;
    }
    attached = true;
    publicationHint(true); // Native installs its watcher before this authoritative read.
    const usageBoundary = effects.refreshSnapshot(sid);
    if (state.contextUsageReads.after === null && effects.contextUsageInvalidated(sid)) {
      // A panel remount must not let pre-compaction in-flight reads revive unknown usage.
      state.contextUsageReads.after = usageBoundary;
      state.contextUsageReads.latest = usageBoundary;
      state.contextUsageReads.latestState = usageBoundary;
    }
    effects.refreshCommands(sid);
    effects.refreshSettings(sid);
  };

  const ready = setupListeners().catch((error: unknown) => {
    cleanupListeners();
    if (!cancelled) {
      if (cockpitSid !== null) effects.receiptUnavailable(cockpitSid);
      onListenerError(error);
    }
  });

  const dispose = () => {
    flushBufferedStreams();
    cancelled = true;
    context.compactionRequests?.clear();
    resetRunSafety();
    livenessObserver?.dispose();
    if (delayedGitSyncRetry !== null) {
      clock.clearTimeout(delayedGitSyncRetry);
      delayedGitSyncRetry = null;
    }
    if (livenessInterval !== null) {
      clock.clearInterval(livenessInterval);
      livenessInterval = null;
    }
    if (receiptRetry !== null) clock.clearTimeout(receiptRetry);
    receiptRetry = null;
    clearScheduledStreamFlush();
    cleanupListeners();
  };

  return { ready, dispose };
}
