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
  onPiRpcCompactionStart,
  onPiRpcCompactionEnd,
  onPiRpcResponse,
  onPiRpcError,
  onPiRpcToolCallUpdate,
  onPiRpcWorkspaceCommands,
} from "../services/piRpcEvents";
import { notificationPush } from "../store/slices/uiPrefsSlice";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../store/slices/networkAvailabilitySlice";
import { flushPendingGitSync, loadAllGitStatus } from "../store/thunks/gitThunks";
import { syncWorkspaceOnPiStart } from "../services/git";
import { isNativePiGitSyncEnabled } from "../lib/nativeGitSync";
import { classifyNetworkFailure } from "../lib/networkAvailability";
import {
  PI_RPC_IDLE_SETTLE_GRACE_MS,
  TURN_DONE_GIT_SYNC_RETRY_DELAY_MS,
} from "./piRpcEventRouting";
import { createPiRpcEventRouter } from "./piRpcEventRouter";

export interface PiRpcEventSetters {
  /** Data-only setters (no UI visibility mutations — A14 compliant) */
  setCurrentModel: (model: string | null) => void;
  setContextPct: (pct: number) => void;
  setSessionCost: (cost: number) => void;
  setTurnCount: (count: number) => void;
  setAvailableModels: (models: AvailableModel[]) => void;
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
) {
  /** Guard: only dispatch turnRunning once per turn (not on every streaming token). */
  const turnActiveRef = useRef(false);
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

  // Built-in commands always available (sidecar includes them; RPC only returns extensions)
  const builtins = useMemo(
    () => [
      { name: "compact", description: "Compact session context", source: "builtin" },
      { name: "fork", description: "Browse and fork session entries", source: "builtin" },
      { name: "login", description: "Login (CLI only — use external pi CLI)", source: "builtin" },
      { name: "logout", description: "Logout (CLI only — use external pi CLI)", source: "builtin" },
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
    let idleSettleTimer: ReturnType<typeof setTimeout> | null = null;
    let compactionActive = false;
    /* Reset turn guard on session switch */
    turnActiveRef.current = false;

    const notifyGitSyncIssue = (message: string) => {
      dispatch(
        notificationPush({
          id: `pi-git-sync:${sid}:${Date.now()}`,
          type: message.startsWith("⚠️") ? "warning" : "error",
          message,
        }),
      );
    };

    const clearPendingIdleSettle = () => {
      if (idleSettleTimer !== null) {
        clearTimeout(idleSettleTimer);
        idleSettleTimer = null;
      }
    };

    const scheduleIdleSettle = (settle: () => void) => {
      clearPendingIdleSettle();
      idleSettleTimer = setTimeout(() => {
        idleSettleTimer = null;
        if (!cancelled) {
          settle();
        }
      }, PI_RPC_IDLE_SETTLE_GRACE_MS);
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
            notifyGitSyncIssue(message);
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
            notifyGitSyncIssue(`Pi git sync failed: ${message}`);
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
        toolInfoMap: toolInfoMapRef.current,
        seenFileEditedRecordIds: seenFileEditedRecordIdsRef.current,
        getCompactionActive: () => compactionActive,
        setCompactionActive: (active) => {
          compactionActive = active;
        },
        clearPendingIdleSettle,
        scheduleIdleSettle,
      },
    });

    const setupListeners = async () => {
      listeners.push(await onPiRpcStatus(router.handleStatus));
      listeners.push(await onPiRpcText(router.handleText));
      listeners.push(await onPiRpcThinking(router.handleThinking));
      listeners.push(await onPiRpcThinkingEnd(router.handleThinkingEnd));
      listeners.push(await onPiRpcMessageEnd(router.handleMessageEnd));
      listeners.push(await onPiRpcToolUse(router.handleToolUse));
      listeners.push(await onPiRpcToolCallUpdate(router.handleToolCallUpdate));
      listeners.push(await onPiRpcToolResult(router.handleToolResult));
      listeners.push(await onPiRpcFileEditing(router.handleFileEditing));
      listeners.push(await onPiRpcFileEdited(router.handleFileEdited));
      listeners.push(await onPiRpcQuestion(router.handleQuestion));
      listeners.push(await onPiRpcDone(router.handleDone));
      listeners.push(await onPiRpcCompactionStart(router.handleCompactionStart));
      listeners.push(await onPiRpcCompactionEnd(router.handleCompactionEnd));
      listeners.push(await onPiRpcResponse(router.handleResponse));
      listeners.push(await onPiRpcError(router.handleError));
      listeners.push(await onPiRpcWorkspaceCommands(router.handleWorkspaceCommands));

      if (!cancelled) {
        refreshPiRpcSessionSnapshot(sid);
        refreshPiRpcCommands(sid);
        refreshPiRpcSettings(sid);
      }
    };

    void setupListeners();

    return () => {
      cancelled = true;
      if (delayedGitSyncRetry !== null) {
        clearTimeout(delayedGitSyncRetry);
        delayedGitSyncRetry = null;
      }
      clearPendingIdleSettle();
      listeners.forEach((u) => u());
    };
  }, [sessionId, cockpitSessionId, pendingPromptPreviewRef, dispatch, setters, workspaceRoot]);
}
