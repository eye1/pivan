import { createPiRpcEventRouter } from "./router";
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
    handler: SessionEventRouter[K],
    sessionId: string,
  ) => Promise<() => void>;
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
  const receiptObserver = guardJobObserver(context.observations?.receipts);
  const livenessObserver = guardJobObserver(context.observations?.liveness);
  receiptObserver?.active(cockpitSid !== null);
  livenessObserver?.active(false);
  const listeners: Array<() => void> = [];
  let cancelled = false;
  let delayedGitSyncRetry: unknown | null = null;
  let livenessInterval: unknown | null = null;
  let receiptInFlight = false;
  let receiptFailures = 0;
  let receiptUnsupported = false;
  let attached = !recover;
  const reconcileReceipts = async () => {
    if (
      cancelled ||
      !attached ||
      receiptFence?.unavailable ||
      cockpitSid === null ||
      receiptInFlight ||
      receiptUnsupported ||
      receiptFailures >= 30
    )
      return;
    receiptInFlight = true;
    const attempt = receiptObserver?.start() ?? null;
    try {
      receiptUnsupported = !(await effects.reconcileReceipts(
        cockpitSid,
        sid,
        receiptFence?.publications,
      ));
      if (!cancelled && !receiptUnsupported) await effects.reconcileReady(sid, receiptFence?.ready);
      receiptObserver?.finish(attempt, cancelled || receiptUnsupported ? "cancelled" : "success");
      if (receiptUnsupported) receiptObserver?.active(false);
      receiptFailures = 0;
    } catch {
      receiptObserver?.finish(attempt, cancelled ? "cancelled" : "failure");
      receiptFailures += 1;
      if (receiptFailures >= 30) receiptObserver?.active(false);
      if (receiptFailures === 30 && !cancelled) effects.receiptUnavailable(cockpitSid);
    } finally {
      receiptInFlight = false;
    }
  };
  const receiptInterval = clock.interval(() => {
    void reconcileReceipts();
  }, 1_000);
  void reconcileReceipts();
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

  livenessInterval = clock.interval(() => {
    if (cancelled || !state.turnActive || pendingProbe || probeAttempts >= QUIET_STATE_MAX_ATTEMPTS)
      return;
    const now = clock.now();
    if (now - lastProgressAt < QUIET_RUN_RECONCILE_AFTER_MS || now < nextProbeAt) return;
    probeAttempts += 1;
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
  }, QUIET_RUN_RECONCILE_INTERVAL_MS);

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
  const bufferedToolCallUpdateIndexById = new Map<string, number>();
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
    bufferedToolCallUpdateIndexById.clear();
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
    const existingIndex = bufferedToolCallUpdateIndexById.get(payload.id);
    if (existingIndex !== undefined) {
      bufferedStreamUpdates[existingIndex] = { kind: "tool-call", ...payload };
    } else {
      bufferedToolCallUpdateIndexById.set(payload.id, bufferedStreamUpdates.length);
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

  const handleResponseWithLiveness = (payload: Parameters<typeof router.handleResponse>[0]) => {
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
      if (!options.buffered) flushBufferedStreams();
      const wasActive = state.turnActive;
      handle(payload);
      livenessObserver?.active(state.turnActive);
      if (wasActive && !state.turnActive) resetRunSafety();
    }, sid);
    if (cancelled) unlisten();
    else listeners.push(unlisten);
  };

  const setupListeners = async () => {
    await register(source.handleResponse, handleResponseWithLiveness, { response: true });
    if (cancelled) return;
    onResponseListenerReady();
    await register(source.handleStatus, router.handleStatus, { activity: false });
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
    await register(source.handleDone, router.handleDone);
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
        if (payload.eventType !== "response_measurement") markProgress();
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
    await register(source.handleCompactionStart, router.handleCompactionStart);
    await register(source.handleCompactionEnd, (payload) => {
      router.handleCompactionEnd(payload);
      compactSettlementPending = !payload.aborted && !payload.willRetry && !payload.errorMessage;
    });
    await register(source.handleError, router.handleError);
    await register(source.handleWorkspaceCommands, router.handleWorkspaceCommands, {
      activity: false,
    });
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
      questionPending = recovered.questionPending;
      recovered.executingTools.forEach((id) => executingTools.add(id));
      recovered.release();
      attached = true;
    }
    effects.refreshSnapshot(sid);
    effects.refreshCommands(sid);
    effects.refreshSettings(sid);
  };

  const ready = setupListeners().catch((error: unknown) => {
    cleanupListeners();
    if (!cancelled) {
      onListenerError(error);
    }
  });

  const dispose = () => {
    flushBufferedStreams();
    cancelled = true;
    resetRunSafety();
    receiptObserver?.dispose();
    livenessObserver?.dispose();
    if (delayedGitSyncRetry !== null) {
      clock.clearTimeout(delayedGitSyncRetry);
      delayedGitSyncRetry = null;
    }
    if (livenessInterval !== null) {
      clock.clearInterval(livenessInterval);
      livenessInterval = null;
    }
    clock.clearInterval(receiptInterval);
    clearScheduledStreamFlush();
    cleanupListeners();
  };

  return { ready, dispose };
}
