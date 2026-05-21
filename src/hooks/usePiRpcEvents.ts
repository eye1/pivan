import { useEffect, useRef, type MutableRefObject } from "react";
import { type UnlistenFn } from "@tauri-apps/api/event";
import type { AppDispatch } from "../store/store";
import type { AvailableModel, TreeEntry } from "../types/piRpc";
import { piRpcSendRaw } from "../services/piRpc";
import {
  onPiRpcStatus,
  onPiRpcText,
  onPiRpcThinking,
  onPiRpcThinkingEnd,
  onPiRpcMessageEnd,
  onPiRpcToolUse,
  onPiRpcToolResult,
  onPiRpcQuestion,
  onPiRpcDone,
  onPiRpcResponse,
  onPiRpcError,
  onPiRpcToolCallUpdate,
  onPiRpcClaudeCommands,
} from "../services/piRpcEvents";
import {
  sessionConnected,
  sessionDisconnected,
  sessionError,
  turnRunning,
  turnIdle,
  textReceived,
  thinkingReceived,
  toolCallUpdate,
  toolUseStarted,
  toolUseEnded,
  questionReceived,
  clearActivity,
  messageFinalized,
} from "../store/slices/piRpcSlice";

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
  dispatch: AppDispatch,
  setters: PiRpcEventSetters,
  unlistenersRef: MutableRefObject<UnlistenFn[]>,
) {
  /** Guard: only dispatch turnRunning once per turn (not on every streaming token). */
  const turnActiveRef = useRef(false);
  /** Track current tool name + file path for tool-result syntax highlighting. */
  const currentToolInfoRef = useRef<{ name: string; filePath?: string } | null>(null);
  /** Accumulate claude commands from pi-rpc:claude-commands events (arrives separately from get_commands). */
  const claudeCmdsRef = useRef<Array<{ name: string; description: string; source: string }>>([]);

  useEffect(() => {
    const sid = sessionId;
    const listeners: UnlistenFn[] = [];
    let cancelled = false;
    /* Reset turn guard on session switch */
    turnActiveRef.current = false;

    const setupListeners = async () => {
      listeners.push(
        await onPiRpcStatus((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          const { status: st, message } = payload;
          if (st === "connected") {
            dispatch(sessionConnected(payload.sessionId));
            // Fetch initial state now that the session is connected
            void piRpcSendRaw(payload.sessionId, JSON.stringify({ type: "get_state" }));
            void piRpcSendRaw(payload.sessionId, JSON.stringify({ type: "get_session_stats" }));
          } else if (st === "disconnected") {
            turnActiveRef.current = false;
            dispatch(sessionDisconnected(payload.sessionId));
          } else if (st === "idle") {
            turnActiveRef.current = false;
            dispatch(turnIdle(payload.sessionId));
            // Refresh state after each turn (model may have changed)
            void piRpcSendRaw(payload.sessionId, JSON.stringify({ type: "get_state" }));
            void piRpcSendRaw(payload.sessionId, JSON.stringify({ type: "get_session_stats" }));
          } else if (message) {
            turnActiveRef.current = false;
            dispatch(sessionError({ sessionId: payload.sessionId, message }));
          }
        }),
      );

      listeners.push(
        await onPiRpcText((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          if (!turnActiveRef.current) {
            turnActiveRef.current = true;
            dispatch(turnRunning(payload.sessionId));
          }
          dispatch(textReceived({ sessionId: payload.sessionId, delta: payload.delta }));
        }),
      );

      listeners.push(
        await onPiRpcThinking((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          if (!turnActiveRef.current) {
            turnActiveRef.current = true;
            dispatch(turnRunning(payload.sessionId));
          }
          dispatch(thinkingReceived({ sessionId: payload.sessionId, delta: payload.delta }));
        }),
      );

      listeners.push(
        await onPiRpcThinkingEnd((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          void piRpcSendRaw(sid, JSON.stringify({ type: "get_session_stats" }));
        }),
      );

      listeners.push(
        await onPiRpcMessageEnd((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          dispatch(messageFinalized(sid));
          void piRpcSendRaw(sid, JSON.stringify({ type: "get_session_stats" }));
        }),
      );

      listeners.push(
        await onPiRpcToolUse((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          if (!turnActiveRef.current) {
            turnActiveRef.current = true;
            dispatch(turnRunning(payload.sessionId));
          }
          // Track tool info for tool-result syntax highlighting
          const input = payload.input as Record<string, unknown> | undefined;
          const filePath = (input?.file_path as string) ?? (input?.path as string) ?? undefined;
          currentToolInfoRef.current = { name: payload.name, filePath };
          dispatch(
            toolUseStarted({
              sessionId: payload.sessionId,
              id: payload.id,
              name: payload.name,
              input: payload.input,
              editDiff: payload.editDiff,
            }),
          );
        }),
      );

      listeners.push(
        await onPiRpcToolCallUpdate((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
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
          if (cancelled || payload.sessionId !== sid) return;
          const toolInfo = currentToolInfoRef.current;
          dispatch(
            toolUseEnded({
              sessionId: payload.sessionId,
              toolUseId: payload.toolUseId,
              content: payload.content,
              isError: Boolean(payload.isError),
              toolName: toolInfo?.name,
              filePath: toolInfo?.filePath,
            }),
          );
          currentToolInfoRef.current = null;
          void piRpcSendRaw(sid, JSON.stringify({ type: "get_session_stats" }));
        }),
      );

      listeners.push(
        await onPiRpcQuestion((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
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
          if (cancelled || payload.sessionId !== sid) return;
          turnActiveRef.current = false;
          dispatch(turnIdle(payload.sessionId));
          void piRpcSendRaw(payload.sessionId, JSON.stringify({ type: "get_state" }));
          void piRpcSendRaw(payload.sessionId, JSON.stringify({ type: "get_session_stats" }));
        }),
      );

      listeners.push(
        await onPiRpcResponse((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          const { command, data } = payload;

          if (command === "get_state") {
            const s = data as {
              model?: { provider?: string; id?: string; modelId?: string } | null;
              tokensUsed?: number;
              contextWindow?: number;
              cost?: number;
              messageCount?: number;
            };
            if (s?.model) {
              const provider = s.model.provider;
              const modelId = s.model.id ?? s.model.modelId;
              if (provider && modelId) {
                setters.setCurrentModel(`${provider}/${modelId}`);
              }
            }
            if (typeof s?.cost === "number") setters.setSessionCost(s.cost);
            if (typeof s?.messageCount === "number") {
              setters.setTurnCount(s.messageCount);
            }
            const used = s?.tokensUsed ?? 0;
            const ctx = s?.contextWindow ?? 0;
            setters.setContextPct(ctx > 0 ? Math.round((used / ctx) * 100) : 0);
          } else if (command === "set_model") {
            const m = data as { provider?: string; id?: string } | null;
            if (m?.provider && m?.id) setters.setCurrentModel(`${m.provider}/${m.id}`);
          } else if (command === "get_available_models") {
            const m = data as { models?: AvailableModel[] };
            if (m?.models) setters.setAvailableModels(m.models);
          } else if (command === "get_commands") {
            const c = data as {
              commands?: Array<{ name: string; description?: string; source?: string }>;
            };
            // Built-in commands always available (sidecar includes them; RPC only returns extensions)
            const builtins = [
              { name: "compact", description: "Compact session context", source: "builtin" },
              { name: "fork", description: "Browse and fork session entries", source: "builtin" },
              { name: "login", description: "Login (CLI only — use terminal)", source: "builtin" },
              {
                name: "logout",
                description: "Logout (CLI only — use terminal)",
                source: "builtin",
              },
              { name: "model", description: "Select model", source: "builtin" },
              { name: "name", description: "Rename session tab", source: "builtin" },
              { name: "new", description: "Start a new session", source: "builtin" },
              { name: "resume", description: "Resume a past session", source: "builtin" },
              { name: "settings", description: "Open settings", source: "builtin" },
            ];
            const rpcCmds = (c?.commands ?? []).map((x) => ({
              name: x.name,
              description: x.description ?? "",
              source: x.source ?? "",
            }));
            // Merge builtins + RPC commands + claude commands (claude arrives separately via pi-rpc:claude-commands)
            const claudeCmds = claudeCmdsRef.current;
            const rpcNames = new Set(rpcCmds.map((x) => x.name));
            const claudeNames = new Set(claudeCmds.map((x) => x.name));
            const merged = [
              ...builtins.filter((b) => !rpcNames.has(b.name) && !claudeNames.has(b.name)),
              ...rpcCmds,
              ...claudeCmds,
            ].sort((a, b) => a.name.localeCompare(b.name));
            setters.setAllCommands(merged);
          } else if (command === "list_sessions") {
            const s = data as {
              sessions?: Array<{ id: string; path: string; label: string; timestamp: string }>;
            };
            if (s?.sessions) setters.setResumeSessions(s.sessions);
          } else if (
            command === "resume_session" ||
            command === "switch_session" ||
            command === "new_session"
          ) {
            dispatch(clearActivity(sessionId));
            dispatch(turnIdle(sessionId));
            setters.setInputText("");
            setters.inputRef.current?.focus();
          } else if (command === "get_session_stats") {
            const stats = data as {
              tokens?: { input?: number; output?: number; total?: number };
              cost?: number;
              contextUsage?: { tokens?: number; contextWindow?: number; percent?: number };
              assistantMessages?: number;
            };
            if (typeof stats?.cost === "number") setters.setSessionCost(stats.cost);
            const pct = stats?.contextUsage?.percent ?? 0;
            setters.setContextPct(pct);
            if (typeof stats?.assistantMessages === "number") {
              setters.setTurnCount(stats.assistantMessages);
            }
          } else if (command === "get_settings") {
            const s = data as { settings?: Record<string, unknown> };
            if (s?.settings) setters.setSettingsData(s.settings);
          } else if (command === "set_setting") {
            const s = data as { key?: string; value?: unknown };
            if (s?.key) {
              setters.setSettingsData((prev) => (prev ? { ...prev, [s.key!]: s.value } : null));
              void piRpcSendRaw(sid, JSON.stringify({ type: "get_commands" }));
            }
          } else if (command === "get_session_tree") {
            const t = data as { entries?: TreeEntry[] };
            if (t?.entries) setters.setTreeEntries(t.entries);
          } else if (command === "clone") {
            dispatch(clearActivity(sessionId));
          } else if (command === "compact") {
            setters.setIsCompacting(false);
            void piRpcSendRaw(sid, JSON.stringify({ type: "get_state" }));
            void piRpcSendRaw(sid, JSON.stringify({ type: "get_session_stats" }));
          }
        }),
      );

      listeners.push(
        await onPiRpcError((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          turnActiveRef.current = false;
          setters.setIsCompacting(false);
          dispatch(sessionError({ sessionId: payload.sessionId, message: payload.message }));
        }),
      );

      listeners.push(
        await onPiRpcClaudeCommands((payload) => {
          if (cancelled || payload.sessionId !== sid) return;
          claudeCmdsRef.current = payload.commands ?? [];
        }),
      );

      if (!cancelled) {
        unlistenersRef.current = listeners;
        void piRpcSendRaw(sid, JSON.stringify({ type: "get_state" }));
        void piRpcSendRaw(sid, JSON.stringify({ type: "get_session_stats" }));
        void piRpcSendRaw(sid, JSON.stringify({ type: "get_commands" }));
        void piRpcSendRaw(sid, JSON.stringify({ type: "get_settings" }));
      }
    };

    void setupListeners();

    return () => {
      cancelled = true;
      listeners.forEach((u) => u());
    };
  }, [sessionId, dispatch, setters, unlistenersRef]);
}
