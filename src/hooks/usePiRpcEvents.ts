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
import { TURN_DONE_GIT_SYNC_RETRY_DELAY_MS } from "./piRpcEventRouting";
import { createPiRpcEventRouter } from "./piRpcEventRouter";
import { profileUiEventHandler } from "../lib/uiResponsivenessProfiler";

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
    let compactionActive = false;
    /* Reset turn guards on session switch */
    turnActiveRef.current = false;
    turnIdleSettledRef.current = false;
    pendingKanbanCostRefreshRef.current = false;

    const notifyGitSyncIssue = (message: string) => {
      dispatch(
        notificationPush({
          id: `pi-git-sync:${sid}:${Date.now()}`,
          type: message.startsWith("⚠️") ? "warning" : "error",
          message,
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

    const setupListeners = async () => {
      listeners.push(
        await onPiRpcStatus((payload) =>
          profileUiEventHandler("pi-rpc", "status", () => router.handleStatus(payload)),
        ),
      );
      listeners.push(
        await onPiRpcText((payload) =>
          profileUiEventHandler("pi-rpc", "text", () => router.handleText(payload)),
        ),
      );
      listeners.push(
        await onPiRpcThinking((payload) =>
          profileUiEventHandler("pi-rpc", "thinking", () => router.handleThinking(payload)),
        ),
      );
      listeners.push(
        await onPiRpcThinkingEnd((payload) =>
          profileUiEventHandler("pi-rpc", "thinking-end", () => router.handleThinkingEnd(payload)),
        ),
      );
      listeners.push(
        await onPiRpcMessageEnd((payload) =>
          profileUiEventHandler("pi-rpc", "message-end", () => router.handleMessageEnd(payload)),
        ),
      );
      listeners.push(
        await onPiRpcToolUse((payload) =>
          profileUiEventHandler("pi-rpc", "tool-use", () => router.handleToolUse(payload), {
            toolName: payload.name,
          }),
        ),
      );
      listeners.push(
        await onPiRpcToolCallUpdate((payload) =>
          profileUiEventHandler(
            "pi-rpc",
            "toolcall-update",
            () => router.handleToolCallUpdate(payload),
            { toolName: payload.name },
          ),
        ),
      );
      listeners.push(
        await onPiRpcToolResult((payload) =>
          profileUiEventHandler("pi-rpc", "tool-result", () => router.handleToolResult(payload), {
            isError: payload.isError,
          }),
        ),
      );
      listeners.push(
        await onPiRpcFileEditing((payload) =>
          profileUiEventHandler("pi-rpc", "file-editing", () => router.handleFileEditing(payload)),
        ),
      );
      listeners.push(
        await onPiRpcFileEdited((payload) =>
          profileUiEventHandler("pi-rpc", "file-edited", () => router.handleFileEdited(payload), {
            hasDiff: Boolean(payload.diffPayload),
          }),
        ),
      );
      listeners.push(
        await onPiRpcQuestion((payload) =>
          profileUiEventHandler("pi-rpc", "question", () => router.handleQuestion(payload)),
        ),
      );
      listeners.push(
        await onPiRpcDone((payload) =>
          profileUiEventHandler("pi-rpc", "done", () => router.handleDone(payload)),
        ),
      );
      listeners.push(
        await onPiRpcCompactionStart((payload) =>
          profileUiEventHandler(
            "pi-rpc",
            "compaction-start",
            () => router.handleCompactionStart(payload),
            {
              reason: payload.reason,
            },
          ),
        ),
      );
      listeners.push(
        await onPiRpcCompactionEnd((payload) =>
          profileUiEventHandler(
            "pi-rpc",
            "compaction-end",
            () => router.handleCompactionEnd(payload),
            {
              reason: payload.reason,
              aborted: payload.aborted,
            },
          ),
        ),
      );
      listeners.push(
        await onPiRpcResponse((payload) =>
          profileUiEventHandler("pi-rpc", "response", () => router.handleResponse(payload)),
        ),
      );
      listeners.push(
        await onPiRpcError((payload) =>
          profileUiEventHandler("pi-rpc", "error", () => router.handleError(payload), {
            isContextOverflow: payload.isContextOverflow,
          }),
        ),
      );
      listeners.push(
        await onPiRpcWorkspaceCommands((payload) =>
          profileUiEventHandler("pi-rpc", "workspace-commands", () =>
            router.handleWorkspaceCommands(payload),
          ),
        ),
      );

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
      listeners.forEach((u) => u());
    };
  }, [sessionId, cockpitSessionId, pendingPromptPreviewRef, dispatch, setters, workspaceRoot]);
}
