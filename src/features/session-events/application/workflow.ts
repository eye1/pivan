import { createPiRpcEventRouter } from "./router";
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

/** One subscription lifetime. Disposal flushes accepted streams, then rejects late work. */
export function createSessionEventWorkflow(
  context: SessionEventContext,
  source: SessionEventSource,
  memory: SessionEventMemory,
  onResponseListenerReady: () => void,
  onListenerError: (error: unknown) => void,
) {
  const { sessionId: sid, cockpitSessionId: cockpitSid, clock, effects, facts } = context;
  const state = createSessionRoutingState(memory);
  const listeners: Array<() => void> = [];
  let cancelled = false;
  let delayedGitSyncRetry: unknown | null = null;
  let livenessInterval: unknown | null = null;
  let receiptInFlight = false;
  let receiptFailures = 0;
  let receiptUnsupported = false;
  const reconcileReceipts = async () => {
    if (
      cancelled ||
      cockpitSid === null ||
      receiptInFlight ||
      receiptUnsupported ||
      receiptFailures >= 30
    )
      return;
    receiptInFlight = true;
    try {
      receiptUnsupported = !(await effects.reconcileReceipts(cockpitSid, sid));
      if (!cancelled && !receiptUnsupported) await effects.reconcileReady(sid);
      receiptFailures = 0;
    } catch {
      receiptFailures += 1;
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
  let pendingLivenessCheckAt = 0;
  let compactSettlementPending = false;
  const markProgress = () => {
    lastProgressAt = clock.now();
    compactSettlementPending = false;
  };
  const cleanupListeners = () => {
    listeners.splice(0).forEach((unlisten) => unlisten());
  };

  livenessInterval = clock.interval(() => {
    if (cancelled || !state.turnActive || pendingLivenessCheckAt > 0) return;
    const now = clock.now();
    if (now - lastProgressAt < QUIET_RUN_RECONCILE_AFTER_MS) return;
    pendingLivenessCheckAt = now;
    facts.statusReceived({
      sessionId: sid,
      status:
        "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
      running: true,
    });
    effects.refreshState(sid);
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

  const isActiveGetState = (data: unknown): boolean => {
    const state = data as {
      isStreaming?: boolean;
      isCompacting?: boolean;
      pendingMessageCount?: number;
    } | null;
    return Boolean(
      state?.isStreaming || state?.isCompacting || (state?.pendingMessageCount ?? 0) > 0,
    );
  };

  const handleResponseWithLiveness = (payload: Parameters<typeof router.handleResponse>[0]) => {
    const pendingAt = pendingLivenessCheckAt;
    const isPendingLivenessState = pendingAt > 0 && payload.command === "get_state";
    if (!isPendingLivenessState) {
      markProgress();
      router.handleResponse(payload);
      return;
    }

    pendingLivenessCheckAt = 0;
    if (lastProgressAt >= pendingAt) {
      router.handleResponse(payload);
      return;
    }
    if (payload.success === false) {
      router.handleResponse(payload);
      facts.statusReceived({
        sessionId: payload.sessionId,
        status:
          "Pi RPC did not answer quiet-session reconciliation; use Ctrl+C or Escape for manual recovery if it remains unresponsive.",
        running: true,
      });
      return;
    }
    if (isActiveGetState(payload.data)) {
      markProgress();
      router.handleResponse(payload);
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
    compactSettlementPending = false;
    router.handleResponse(payload);
    router.handleDone({ sessionId: payload.sessionId });
  };

  // Transport registration is an outbound capability. The workflow owns order,
  // progress and stream boundaries; no subscription can publish after disposal.
  const register = async <T extends { sessionId: string }>(
    subscribe: (handler: (payload: T) => void, sessionId: string) => Promise<() => void>,
    handle: (payload: T) => void,
    options: { buffered?: boolean; response?: boolean } = {},
  ) => {
    if (cancelled) return;
    const unlisten = await subscribe((payload) => {
      if (cancelled || payload.sessionId !== sid) return;
      if (!options.response) markProgress();
      if (!options.buffered) flushBufferedStreams();
      handle(payload);
    }, sid);
    if (cancelled) unlisten();
    else listeners.push(unlisten);
  };

  const setupListeners = async () => {
    await register(source.handleResponse, handleResponseWithLiveness, { response: true });
    if (cancelled) return;
    onResponseListenerReady();
    await register(source.handleStatus, router.handleStatus);
    await register(source.handleText, enqueueText, { buffered: true });
    await register(source.handleThinking, enqueueThinking, { buffered: true });
    await register(source.handleThinkingEnd, router.handleThinkingEnd);
    await register(source.handleMessageEnd, router.handleMessageEnd);
    await register(source.handleToolUse, router.handleToolUse);
    await register(source.handleToolCallUpdate, enqueueToolCallUpdate, { buffered: true });
    await register(source.handleToolResult, router.handleToolResult);
    await register(source.handleFileEditing, router.handleFileEditing);
    await register(source.handleFileEdited, router.handleFileEdited);
    await register(source.handleQuestion, router.handleQuestion);
    await register(source.handleDone, router.handleDone);
    await register(source.handleAgentStart, router.handleAgentStart);
    await register(source.handleAgentEnd, router.handleAgentEnd);
    await register(source.handleToolOutputUpdate, router.handleToolOutputUpdate);
    await register(source.handleQueueUpdate, router.handleQueueUpdate);
    await register(
      source.handleProgress,
      (payload) => {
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
      { buffered: true },
    );
    await register(source.handleCompactionStart, router.handleCompactionStart);
    await register(source.handleCompactionEnd, (payload) => {
      router.handleCompactionEnd(payload);
      compactSettlementPending = !payload.aborted && !payload.willRetry && !payload.errorMessage;
    });
    await register(source.handleError, router.handleError);
    await register(source.handleWorkspaceCommands, router.handleWorkspaceCommands);
    if (cancelled) {
      cleanupListeners();
      return;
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
