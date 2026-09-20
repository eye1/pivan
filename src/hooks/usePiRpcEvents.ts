import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { type UnlistenFn } from "@tauri-apps/api/event";
import type { AppDispatch } from "../store/store";
import type { AvailableModel, TreeEntry } from "../types/piRpc";
import { mergeCommands } from "../lib/pi";
import { type PiRpcToolInfoMap } from "../lib/piRpcToolMetadata";
import {
  refreshPiRpcCommands,
  refreshPiRpcSessionSnapshot,
  refreshPiRpcSettings,
  refreshPiRpcState,
} from "../services/piRpcRefresh";
import {
  onPiRpcStatus,
  onPiRpcText,
  onPiRpcThinking,
  onPiRpcThinkingEnd,
  onPiRpcMessageEnd,
  onPiRpcToolUse,
  onPiRpcToolResult,
  onPiRpcFileEditing,
  onPiRpcFileEdited,
  onPiRpcQuestion,
  onPiRpcDone,
  onPiRpcAgentStart,
  onPiRpcAgentEnd,
  onPiRpcToolOutputUpdate,
  onPiRpcQueueUpdate,
  onPiRpcProgress,
  onPiRpcCompactionStart,
  onPiRpcCompactionEnd,
  onPiRpcResponse,
  onPiRpcError,
  onPiRpcToolCallUpdate,
  onPiRpcWorkspaceCommands,
} from "../services/piRpcEvents";
import { statusReceived } from "../store/slices/piRpcSlice";
import { gitSyncDiagnosticCleared, gitSyncDiagnosticSet } from "../store/slices/gitSlice";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../store/slices/networkAvailabilitySlice";
import { flushPendingGitSync, loadAllGitStatus } from "../store/thunks/gitThunks";
import { syncWorkspaceOnPiStart } from "../services/git";
import { isNativePiGitSyncEnabled } from "../lib/nativeGitSync";
import { classifyNetworkFailure } from "../lib/networkAvailability";
import { TURN_DONE_GIT_SYNC_RETRY_DELAY_MS } from "./piRpcEventRouting";
import { createPiRpcEventRouter } from "./piRpcEventRouter";
import { profileUiEventHandler } from "../lib/uiResponsivenessProfiler";
import { reconcileTaskCreatedReceipts } from "../store/thunks/harnessThunks";
import { reconcileTaskReady } from "../store/thunks/taskReadyThunks";
import { notificationPush } from "../store/slices/uiPrefsSlice";

const QUIET_RUN_RECONCILE_AFTER_MS = 20_000;
const QUIET_RUN_RECONCILE_INTERVAL_MS = 15_000;

function isGitIndexLockContention(message: string): boolean {
  const normalized = message.replace(/\\/g, "/").toLowerCase();
  return (
    normalized.includes("unable to create") &&
    normalized.includes(".git/index.lock") &&
    normalized.includes("file exists")
  );
}

export interface PiRpcEventSetters {
  /** Data-only setters (no UI visibility mutations — A14 compliant) */
  setCurrentModel: (model: string | null) => void;
  setCurrentThinkingLevel: (level: string | null) => void;
  setContextPct: (pct: number) => void;
  setSessionCost: (cost: number) => void;
  setTurnCount: (count: number) => void;
  setAvailableModels: (models: AvailableModel[]) => void;
  refreshThinkingCapabilities?: (model: string | null) => void;
  setAllCommands: (cmds: Array<{ name: string; description: string; source: string }>) => void;
  setResumeSessions: (
    sessions: Array<{ id: string; path: string; label: string; timestamp: string }>,
  ) => void;
  setInputText: (text: string) => void;
  setSettingsData: (
    data:
      | Record<string, unknown>
      | ((prev: Record<string, unknown> | null) => Record<string, unknown> | null),
  ) => void;
  setTreeEntries: (entries: TreeEntry[]) => void;
  setIsCompacting: (compacting: boolean) => void;
  setCompactionLabel: (label: string | null) => void;
  setConfirmedSessionName: (name: string | null) => void;
  prepareSessionNameChange: () => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
}

/**
 * Subscribe to all Tauri pi-rpc events for a given session.
 *
 * A14-compliant: writes only per-session data (Redux actions + local data setters).
 * Never sets UI visibility state — the surface derives visibility from data presence.
 *
 * Tauri transport is delegated to `services/piRpcEvents.ts`; detailed event behavior
 * lives in `piRpcEventRouter.ts`, keeping this hook as a subscription/lifecycle shell.
 */
export function usePiRpcEvents(
  sessionId: string,
  cockpitSessionId: number | null,
  pendingPromptPreviewRef: MutableRefObject<string | null>,
  dispatch: AppDispatch,
  setters: PiRpcEventSetters,
  workspaceRoot?: string | null,
  onResponseListenerReady?: () => void,
) {
  /** Guard: only dispatch turnRunning once per turn (not on every streaming token). */
  const turnActiveRef = useRef(false);
  /** De-dupe idle settlement for the same completed turn. */
  const turnIdleSettledRef = useRef(false);
  /** Persist Kanban dispatcher session cost only for the stats response requested at turn completion. */
  const pendingKanbanCostRefreshRef = useRef(false);
  /** Track tool metadata by tool use ID for reliable tool-result annotation. */
  const toolInfoMapRef = useRef<PiRpcToolInfoMap>(new Map());
  /** File-edited is emitted before tool-result for GUI-owned edit/write calls; skip duplicate result ingestion. */
  const seenFileEditedRecordIdsRef = useRef<Set<string>>(new Set());
  /** Command sources as explicit state so merge is deterministic regardless of event order. */
  const [workspaceCommands, setWorkspaceCommands] = useState<
    Array<{ name: string; description: string; source: string }>
  >([]);
  const [rpcCommands, setRpcCommands] = useState<
    Array<{ name: string; description: string; source: string }>
  >([]);
  const onResponseListenerReadyRef = useRef(onResponseListenerReady);
  useEffect(() => {
    onResponseListenerReadyRef.current = onResponseListenerReady;
  }, [onResponseListenerReady]);

  // Built-in commands always available (sidecar includes them; RPC only returns extensions)
  const builtins = useMemo(
    () => [
      { name: "compact", description: "Compact session context", source: "builtin" },
      { name: "fork", description: "Browse and fork session entries", source: "builtin" },
      { name: "login", description: "Login to a Pi provider in Pivan", source: "builtin" },
      { name: "logout", description: "Logout saved Pi credentials in Pivan", source: "builtin" },
      { name: "model", description: "Select model", source: "builtin" },
      { name: "name", description: "Rename session tab", source: "builtin" },
      { name: "new", description: "Start a new session", source: "builtin" },
      { name: "resume", description: "Resume a past session", source: "builtin" },
      { name: "settings", description: "Open settings", source: "builtin" },
    ],
    [],
  );

  // Derive merged commands deterministically from all three sources
  const allCommands = useMemo(
    () => mergeCommands(builtins, rpcCommands, workspaceCommands),
    [builtins, rpcCommands, workspaceCommands],
  );

  // Sync merged commands to parent whenever they change
  useEffect(() => {
    if (allCommands.length > 0) {
      setters.setAllCommands(allCommands);
    }
  }, [allCommands, setters]);

  useEffect(() => {
    const sid = sessionId;
    const cockpitSid = cockpitSessionId;
    const listeners: UnlistenFn[] = [];
    let cancelled = false;
    let delayedGitSyncRetry: ReturnType<typeof setTimeout> | null = null;
    let livenessInterval: ReturnType<typeof setInterval> | null = null;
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
        receiptUnsupported = !(await dispatch(
          reconcileTaskCreatedReceipts({ sessionId: cockpitSid, rpcSessionId: sid }),
        ).unwrap());
        if (!receiptUnsupported) await dispatch(reconcileTaskReady({ rpcSessionId: sid })).unwrap();
        receiptFailures = 0;
      } catch {
        receiptFailures += 1;
        if (receiptFailures === 30 && !cancelled)
          dispatch(
            notificationPush({
              id: `task-created-unavailable-${cockpitSid}`,
              type: "warning",
              message:
                "Task-created channel unavailable after 30 attempts. Reconnect this AI session to retry delivery.",
            }),
          );
      } finally {
        receiptInFlight = false;
      }
    };
    const receiptInterval = setInterval(() => {
      void reconcileReceipts();
    }, 1_000);
    void reconcileReceipts();
    const lastProgressAtRef = { current: Date.now() };
    const pendingLivenessCheckAtRef = { current: 0 };
    let compactSettlementPending = false;
    const markProgress = () => {
      lastProgressAtRef.current = Date.now();
      compactSettlementPending = false;
    };
    const cleanupListeners = () => {
      listeners.splice(0).forEach((unlisten) => unlisten());
    };
    let compactionActive = false;
    /* Reset turn guards on session switch */
    turnActiveRef.current = false;
    turnIdleSettledRef.current = false;
    pendingKanbanCostRefreshRef.current = false;

    livenessInterval = setInterval(() => {
      if (cancelled || !turnActiveRef.current || pendingLivenessCheckAtRef.current > 0) return;
      const now = Date.now();
      if (now - lastProgressAtRef.current < QUIET_RUN_RECONCILE_AFTER_MS) return;
      pendingLivenessCheckAtRef.current = now;
      dispatch(
        statusReceived({
          sessionId: sid,
          status:
            "Pi is quiet; checking RPC state. If it stays unresponsive, use Ctrl+C or Escape for manual recovery.",
          running: true,
        }),
      );
      refreshPiRpcState(sid);
    }, QUIET_RUN_RECONCILE_INTERVAL_MS);

    const routeGitSyncIssue = (message: string) => {
      dispatch(
        gitSyncDiagnosticSet({
          source: "pi-start",
          severity: message.startsWith("⚠️") ? "warning" : "error",
          message,
          retryable: isGitIndexLockContention(message),
          updatedAt: Date.now(),
        }),
      );
    };

    const runGitSync = (phase: "start" | "turn-done") => {
      if (!isNativePiGitSyncEnabled()) return;

      if (phase === "turn-done") {
        void dispatch(flushPendingGitSync({ sessionId: sid }));
        if (delayedGitSyncRetry !== null) {
          clearTimeout(delayedGitSyncRetry);
        }
        delayedGitSyncRetry = setTimeout(() => {
          delayedGitSyncRetry = null;
          if (!cancelled) {
            void dispatch(flushPendingGitSync({ sessionId: sid }));
          }
        }, TURN_DONE_GIT_SYNC_RETRY_DELAY_MS);
        return;
      }

      void syncWorkspaceOnPiStart()
        .then((message) => {
          dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
          if (message.startsWith("⚠️")) {
            routeGitSyncIssue(message);
          } else {
            dispatch(gitSyncDiagnosticCleared());
          }
          void dispatch(loadAllGitStatus({ background: true }));
        })
        .catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          const networkFailure = classifyNetworkFailure(error);
          if (networkFailure) {
            dispatch(
              networkUnavailableDetected({
                classification: networkFailure,
                sourceAction: "Pi start git sync",
              }),
            );
          } else {
            routeGitSyncIssue(`Pi git sync failed: ${message}`);
          }
          void dispatch(loadAllGitStatus({ background: true }));
        });
    };

    const router = createPiRpcEventRouter({
      sessionId: sid,
      cockpitSessionId: cockpitSid,
      workspaceRoot,
      isCancelled: () => cancelled,
      pendingPromptPreviewRef,
      dispatch,
      setters,
      runGitSync,
      setRpcCommands,
      setWorkspaceCommands,
      state: {
        turnActiveRef,
        turnIdleSettledRef,
        pendingKanbanCostRefreshRef,
        toolInfoMap: toolInfoMapRef.current,
        seenFileEditedRecordIds: seenFileEditedRecordIdsRef.current,
        getCompactionActive: () => compactionActive,
        setCompactionActive: (active) => {
          compactionActive = active;
        },
      },
    });

    type BufferedStreamUpdate =
      | { kind: "text"; sessionId: string; delta: string }
      | { kind: "thinking"; sessionId: string; delta: string }
      | { kind: "tool-call"; sessionId: string; id: string; name: string; input: string };
    const bufferedStreamUpdates: BufferedStreamUpdate[] = [];
    const bufferedToolCallUpdateIndexById = new Map<string, number>();
    let streamFrame: number | null = null;
    let streamTimer: ReturnType<typeof setTimeout> | null = null;

    const clearScheduledStreamFlush = () => {
      if (streamFrame !== null) {
        window.cancelAnimationFrame(streamFrame);
        streamFrame = null;
      }
      if (streamTimer !== null) {
        clearTimeout(streamTimer);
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
    };

    const scheduleBufferedStreamFlush = () => {
      if (streamFrame !== null || streamTimer !== null) return;
      if (typeof window.requestAnimationFrame === "function") {
        streamFrame = window.requestAnimationFrame(() => {
          streamFrame = null;
          flushBufferedStreams();
        });
        return;
      }
      streamTimer = setTimeout(() => {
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
      const pendingAt = pendingLivenessCheckAtRef.current;
      const isPendingLivenessState = pendingAt > 0 && payload.command === "get_state";
      if (!isPendingLivenessState) {
        markProgress();
        router.handleResponse(payload);
        return;
      }

      pendingLivenessCheckAtRef.current = 0;
      if (lastProgressAtRef.current >= pendingAt) {
        router.handleResponse(payload);
        return;
      }
      if (payload.success === false) {
        router.handleResponse(payload);
        dispatch(
          statusReceived({
            sessionId: payload.sessionId,
            status:
              "Pi RPC did not answer quiet-session reconciliation; use Ctrl+C or Escape for manual recovery if it remains unresponsive.",
            running: true,
          }),
        );
        return;
      }
      if (isActiveGetState(payload.data)) {
        markProgress();
        router.handleResponse(payload);
        return;
      }
      if (!compactSettlementPending) {
        dispatch(
          statusReceived({
            sessionId: payload.sessionId,
            status:
              "Pi RPC state reports no active stream or pending messages; reconciling missed settlement.",
            running: true,
          }),
        );
      }
      compactSettlementPending = false;
      router.handleResponse(payload);
      router.handleDone({ sessionId: payload.sessionId });
    };

    const setupListeners = async () => {
      listeners.push(
        await onPiRpcResponse(
          (payload) =>
            profileUiEventHandler("pi-rpc", "response", () => {
              flushBufferedStreams();
              handleResponseWithLiveness(payload);
            }),
          sid,
        ),
      );
      if (cancelled) {
        cleanupListeners();
        return;
      }
      onResponseListenerReadyRef.current?.();

      listeners.push(
        await onPiRpcStatus(
          (payload) =>
            profileUiEventHandler("pi-rpc", "status", () => {
              markProgress();
              flushBufferedStreams();
              router.handleStatus(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcText(
          (payload) =>
            profileUiEventHandler("pi-rpc", "text", () => {
              markProgress();
              enqueueText(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcThinking(
          (payload) =>
            profileUiEventHandler("pi-rpc", "thinking", () => {
              markProgress();
              enqueueThinking(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcThinkingEnd(
          (payload) =>
            profileUiEventHandler("pi-rpc", "thinking-end", () => {
              markProgress();
              flushBufferedStreams();
              router.handleThinkingEnd(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcMessageEnd(
          (payload) =>
            profileUiEventHandler("pi-rpc", "message-end", () => {
              markProgress();
              flushBufferedStreams();
              router.handleMessageEnd(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcToolUse(
          (payload) =>
            profileUiEventHandler(
              "pi-rpc",
              "tool-use",
              () => {
                markProgress();
                flushBufferedStreams();
                router.handleToolUse(payload);
              },
              {
                toolName: payload.name,
              },
            ),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcToolCallUpdate(
          (payload) =>
            profileUiEventHandler(
              "pi-rpc",
              "toolcall-update",
              () => {
                markProgress();
                enqueueToolCallUpdate(payload);
              },
              { toolName: payload.name },
            ),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcToolResult(
          (payload) =>
            profileUiEventHandler(
              "pi-rpc",
              "tool-result",
              () => {
                markProgress();
                flushBufferedStreams();
                router.handleToolResult(payload);
              },
              {
                isError: payload.isError,
              },
            ),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcFileEditing(
          (payload) =>
            profileUiEventHandler("pi-rpc", "file-editing", () => {
              markProgress();
              flushBufferedStreams();
              router.handleFileEditing(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcFileEdited(
          (payload) =>
            profileUiEventHandler(
              "pi-rpc",
              "file-edited",
              () => {
                markProgress();
                flushBufferedStreams();
                router.handleFileEdited(payload);
              },
              {
                hasDiff: Boolean(payload.diffPayload),
              },
            ),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcQuestion(
          (payload) =>
            profileUiEventHandler("pi-rpc", "question", () => {
              markProgress();
              flushBufferedStreams();
              router.handleQuestion(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcDone(
          (payload) =>
            profileUiEventHandler("pi-rpc", "done", () => {
              markProgress();
              flushBufferedStreams();
              router.handleDone(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcAgentStart(
          (payload) =>
            profileUiEventHandler("pi-rpc", "agent-start", () => {
              markProgress();
              flushBufferedStreams();
              router.handleAgentStart(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcAgentEnd(
          (payload) =>
            profileUiEventHandler("pi-rpc", "agent-end", () => {
              markProgress();
              flushBufferedStreams();
              router.handleAgentEnd(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcToolOutputUpdate(
          (payload) =>
            profileUiEventHandler("pi-rpc", "tool-output-update", () => {
              markProgress();
              flushBufferedStreams();
              router.handleToolOutputUpdate(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcQueueUpdate(
          (payload) =>
            profileUiEventHandler("pi-rpc", "queue-update", () => {
              markProgress();
              flushBufferedStreams();
              router.handleQueueUpdate(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcProgress(
          (payload) =>
            profileUiEventHandler("pi-rpc", "progress", () => {
              markProgress();
              flushBufferedStreams();
              router.handleProgress(payload);
            }),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcCompactionStart(
          (payload) =>
            profileUiEventHandler(
              "pi-rpc",
              "compaction-start",
              () => {
                markProgress();
                flushBufferedStreams();
                router.handleCompactionStart(payload);
              },
              {
                reason: payload.reason,
              },
            ),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcCompactionEnd(
          (payload) =>
            profileUiEventHandler(
              "pi-rpc",
              "compaction-end",
              () => {
                markProgress();
                flushBufferedStreams();
                router.handleCompactionEnd(payload);
                compactSettlementPending =
                  !payload.aborted && !payload.willRetry && !payload.errorMessage;
              },
              {
                reason: payload.reason,
                aborted: payload.aborted,
              },
            ),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcError(
          (payload) =>
            profileUiEventHandler(
              "pi-rpc",
              "error",
              () => {
                markProgress();
                flushBufferedStreams();
                router.handleError(payload);
              },
              {
                isContextOverflow: payload.isContextOverflow,
              },
            ),
          sid,
        ),
      );
      listeners.push(
        await onPiRpcWorkspaceCommands(
          (payload) =>
            profileUiEventHandler("pi-rpc", "workspace-commands", () => {
              markProgress();
              flushBufferedStreams();
              router.handleWorkspaceCommands(payload);
            }),
          sid,
        ),
      );

      if (cancelled) {
        cleanupListeners();
        return;
      }
      refreshPiRpcSessionSnapshot(sid);
      refreshPiRpcCommands(sid);
      refreshPiRpcSettings(sid);
    };

    void setupListeners().catch((error: unknown) => {
      cleanupListeners();
      if (!cancelled) {
        console.warn("Failed to register Pi RPC listeners", error);
      }
    });

    return () => {
      flushBufferedStreams();
      cancelled = true;
      if (delayedGitSyncRetry !== null) {
        clearTimeout(delayedGitSyncRetry);
        delayedGitSyncRetry = null;
      }
      if (livenessInterval !== null) {
        clearInterval(livenessInterval);
        livenessInterval = null;
      }
      clearInterval(receiptInterval);
      clearScheduledStreamFlush();
      cleanupListeners();
    };
  }, [sessionId, cockpitSessionId, pendingPromptPreviewRef, dispatch, setters, workspaceRoot]);
}
