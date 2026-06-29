import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { type UnlistenFn } from "@tauri-apps/api/event";
import type { AppDispatch } from "../store/store";
import type { PiRpcDiffPayload } from "../types";
import type { AvailableModel, TreeEntry } from "../types/piRpc";
import { mergeCommands } from "../lib/pi";
import {
  buildPiRpcDiffRecordId,
  canonicalizeDiffPath,
  diffPayloadIdentity,
} from "../lib/diffRecords";
import { rememberToolInfo, takeToolInfo, type PiRpcToolInfoMap } from "../lib/piRpcToolMetadata";
import {
  refreshPiRpcCommands,
  refreshPiRpcSessionSnapshot,
  refreshPiRpcSettings,
  refreshPiRpcStats,
} from "../services/piRpcRefresh";
import { handlePiRpcResponse } from "./piRpcResponseHandlers";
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
import {
  sessionConnected,
  sessionDisconnected,
  sessionError,
  turnRunning,
  turnIdle,
  textReceived,
  thinkingReceived,
  thinkingEnded,
  compactionStarted,
  compactionEnded,
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
} from "../store/slices/piRpcSlice";
import {
  agentBusy,
  agentIdle,
  fileEditing,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { notificationPush } from "../store/slices/uiPrefsSlice";
import {
  networkAvailabilityCleared,
  networkUnavailableDetected,
} from "../store/slices/networkAvailabilitySlice";
import { processPiRpcFileEdited } from "../store/thunks/harnessThunks";
import { flushPendingGitSync, loadAllGitStatus } from "../store/thunks/gitThunks";
import { syncWorkspaceOnPiStart } from "../services/git";
import { isNativePiGitSyncEnabled } from "../lib/nativeGitSync";
import { classifyNetworkFailure } from "../lib/networkAvailability";
import {
  TURN_DONE_GIT_SYNC_RETRY_DELAY_MS,
  compactionLabel,
  piRpcDiffRecordSessionId,
  resolvePiRpcCockpitSessionId,
  shouldHandlePiRpcSessionEvent,
} from "./piRpcEventRouting";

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
 * Tauri transport is delegated to `services/piRpcEvents.ts` — the hook
 * never calls `listen()` directly.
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
    let compactionActive = false;
    /* Reset turn guard on session switch */
    turnActiveRef.current = false;

    const resolveCockpitSessionId = (payloadCockpitSessionId?: number): number | null =>
      resolvePiRpcCockpitSessionId({ cockpitSessionId: cockpitSid, payloadCockpitSessionId });

    const diffRecordIdForPath = (
      toolCallId: string | undefined,
      path: string,
      diffPayload?: PiRpcDiffPayload,
    ): string =>
      buildPiRpcDiffRecordId({
        sessionId: piRpcDiffRecordSessionId(cockpitSid),
        toolCallId,
        path: canonicalizeDiffPath(path, workspaceRoot),
        payloadIdentity: diffPayload ? diffPayloadIdentity(diffPayload) : undefined,
      });

    const markCockpitBusy = (note: string | null = null) => {
      if (cockpitSid === null) return;
      dispatch(agentBusy({ sessionId: cockpitSid, now: Date.now(), note }));
    };

    const markCockpitIdle = () => {
      if (cockpitSid === null) return;
      dispatch(agentIdle({ sessionId: cockpitSid, now: Date.now() }));
    };

    const clearCockpitSession = () => {
      if (cockpitSid === null) return;
      dispatch(harnessSessionEnded({ sessionId: cockpitSid }));
      dispatch(cockpitSessionRemoved(cockpitSid));
      dispatch(diffRecordsClearedForSession(cockpitSid));
      seenFileEditedRecordIdsRef.current.clear();
    };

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

    const ensureTurnRunning = () => {
      if (turnActiveRef.current) return;
      turnActiveRef.current = true;
      dispatch(turnRunning(sid));
      const promptPreview = pendingPromptPreviewRef.current;
      pendingPromptPreviewRef.current = null;
      markCockpitBusy(promptPreview);
    };

    const setupListeners = async () => {
      listeners.push(
        await onPiRpcStatus((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          const { status: st, message } = payload;
          if (st === "connected") {
            dispatch(sessionConnected(payload.sessionId));
            runGitSync("start");
            // Fetch initial state now that the session is connected
            refreshPiRpcSessionSnapshot(payload.sessionId);
          } else if (st === "disconnected") {
            turnActiveRef.current = false;
            compactionActive = false;
            setters.setIsCompacting(false);
            setters.setCompactionLabel(null);
            runGitSync("turn-done");
            dispatch(sessionDisconnected(payload.sessionId));
            clearCockpitSession();
          } else if (st === "idle") {
            turnActiveRef.current = false;
            compactionActive = false;
            setters.setIsCompacting(false);
            setters.setCompactionLabel(null);
            dispatch(turnIdle(payload.sessionId));
            markCockpitIdle();
            // Refresh state after each turn (model may have changed)
            refreshPiRpcSessionSnapshot(payload.sessionId);
          } else if (message) {
            turnActiveRef.current = false;
            runGitSync("turn-done");
            dispatch(sessionError({ sessionId: payload.sessionId, message }));
          }
        }),
      );

      listeners.push(
        await onPiRpcText((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          ensureTurnRunning();
          dispatch(textReceived({ sessionId: payload.sessionId, delta: payload.delta }));
        }),
      );

      listeners.push(
        await onPiRpcThinking((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          ensureTurnRunning();
          dispatch(thinkingReceived({ sessionId: payload.sessionId, delta: payload.delta }));
        }),
      );

      listeners.push(
        await onPiRpcThinkingEnd((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          dispatch(thinkingEnded(payload.sessionId));
          refreshPiRpcStats(sid);
        }),
      );

      listeners.push(
        await onPiRpcMessageEnd((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          refreshPiRpcStats(sid);
        }),
      );

      listeners.push(
        await onPiRpcToolUse((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          ensureTurnRunning();
          // Track tool metadata keyed by tool use ID for reliable result annotation
          rememberToolInfo(toolInfoMapRef.current, payload);
          dispatch(
            toolUseStarted({
              sessionId: payload.sessionId,
              id: payload.id,
              name: payload.name,
              input: payload.input,
            }),
          );
        }),
      );

      listeners.push(
        await onPiRpcToolCallUpdate((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          ensureTurnRunning();
          dispatch(
            toolCallUpdate({
              sessionId: payload.sessionId,
              id: payload.id,
              name: payload.name,
              input: payload.input,
            }),
          );
        }),
      );

      listeners.push(
        await onPiRpcToolResult((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          const toolInfo = takeToolInfo(toolInfoMapRef.current, payload.toolUseId);
          const resultCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
          const diffRecordId =
            payload.diffPayload && resultCockpitSessionId !== null && toolInfo?.filePath
              ? diffRecordIdForPath(payload.toolUseId, toolInfo.filePath, payload.diffPayload)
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
          if (
            payload.diffPayload &&
            resultCockpitSessionId !== null &&
            toolInfo?.filePath &&
            diffRecordId &&
            !seenFileEditedRecordIdsRef.current.has(diffRecordId)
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
          refreshPiRpcStats(sid);
        }),
      );

      listeners.push(
        await onPiRpcFileEditing((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          const targetCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
          if (targetCockpitSessionId === null) return;
          dispatch(fileEditing({ sessionId: targetCockpitSessionId, path: payload.filePath }));
        }),
      );

      listeners.push(
        await onPiRpcFileEdited((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          const targetCockpitSessionId = resolveCockpitSessionId(payload.cockpitSessionId);
          if (targetCockpitSessionId === null) return;
          const canonicalPath = canonicalizeDiffPath(payload.filePath, workspaceRoot);
          const diffRecordId = diffRecordIdForPath(
            payload.toolUseId,
            canonicalPath,
            payload.diffPayload,
          );
          seenFileEditedRecordIdsRef.current.add(diffRecordId);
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
        }),
      );

      listeners.push(
        await onPiRpcQuestion((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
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
        }),
      );

      listeners.push(
        await onPiRpcDone((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          turnActiveRef.current = false;
          compactionActive = false;
          setters.setIsCompacting(false);
          setters.setCompactionLabel(null);
          dispatch(turnIdle(payload.sessionId));
          markCockpitIdle();
          runGitSync("turn-done");
          refreshPiRpcSessionSnapshot(payload.sessionId);
        }),
      );

      listeners.push(
        await onPiRpcCompactionStart((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          const label = compactionLabel(payload.reason);
          const wasCompacting = compactionActive;
          compactionActive = true;
          setters.setCompactionLabel(label);
          setters.setIsCompacting(true);
          ensureTurnRunning();
          if (!wasCompacting) {
            dispatch(compactionStarted({ sessionId: payload.sessionId, reason: payload.reason }));
          }
        }),
      );

      listeners.push(
        await onPiRpcCompactionEnd((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          compactionActive = false;
          setters.setIsCompacting(false);
          setters.setCompactionLabel(null);
          dispatch(
            compactionEnded({
              sessionId: payload.sessionId,
              reason: payload.reason,
              aborted: payload.aborted,
              willRetry: payload.willRetry,
              errorMessage: payload.errorMessage,
            }),
          );
          if (payload.errorMessage || payload.aborted || !payload.willRetry) {
            turnActiveRef.current = false;
            markCockpitIdle();
            runGitSync("turn-done");
          }
        }),
      );

      listeners.push(
        await onPiRpcResponse((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          handlePiRpcResponse({
            payload,
            sessionId,
            dispatch,
            setters,
            setRpcCommands,
          });
        }),
      );

      listeners.push(
        await onPiRpcError((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          if (payload.isContextOverflow) {
            const label = compactionLabel("overflow");
            setters.setCompactionLabel(label);
            setters.setIsCompacting(true);
            ensureTurnRunning();
            if (!compactionActive) {
              compactionActive = true;
              dispatch(compactionStarted({ sessionId: payload.sessionId, reason: "overflow" }));
            }
            return;
          }
          turnActiveRef.current = false;
          compactionActive = false;
          setters.setIsCompacting(false);
          setters.setCompactionLabel(null);
          runGitSync("turn-done");
          dispatch(sessionError({ sessionId: payload.sessionId, message: payload.message }));
        }),
      );

      listeners.push(
        await onPiRpcWorkspaceCommands((payload) => {
          if (
            !shouldHandlePiRpcSessionEvent({
              cancelled,
              payloadSessionId: payload.sessionId,
              activeSessionId: sid,
            })
          )
            return;
          setWorkspaceCommands(payload.commands ?? []);
        }),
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
