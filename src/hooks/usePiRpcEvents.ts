import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { AppDispatch } from "../store/store";
import { mergeCommands, type CompactionRequestTracker } from "../shared/pi";
import { sessionRecovery } from "../app/frontendRecovery";
import { recoveredEffectsFence } from "../app/recoveryIdentity";
import {
  createSessionEventContext,
  createSessionEventMemory,
  createSessionEventWorkflow,
  sessionEventSource,
  type PiRpcEventSetters,
} from "../features/session-events/index";
export type { PiRpcEventSetters } from "../features/session-events/index";

/**
 * Subscribe to all Tauri pi-rpc events for a given session.
 *
 * A14-compliant: writes only per-session data (Redux actions + local data setters).
 * Never sets UI visibility state — the surface derives visibility from data presence.
 *
 * Tauri transport is delegated to `services/piRpcEvents.ts`; detailed event behavior
 * lives in the session-events application boundary; React owns mount/cleanup only.
 */
export function usePiRpcEvents(
  sessionId: string,
  cockpitSessionId: number | null,
  pendingPromptPreviewRef: MutableRefObject<string | null>,
  dispatch: AppDispatch,
  setters: PiRpcEventSetters,
  workspaceRoot?: string | null,
  onResponseListenerReady?: () => void,
  compactionRequests?: CompactionRequestTracker,
) {
  const memory = useRef(createSessionEventMemory());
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
      {
        name: "ci-notifications-ready",
        description: "Allow a CI notification at this exact history position (not task approval)",
        source: "builtin",
      },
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
    const workflow = createSessionEventWorkflow(
      createSessionEventContext({
        sessionId,
        cockpitSessionId,
        workspaceRoot,
        pendingPromptPreviewRef,
        compactionRequests,
        dispatch,
        setters,
        setRpcCommands,
        setWorkspaceCommands,
      }),
      sessionEventSource,
      memory.current,
      () => onResponseListenerReadyRef.current?.(),
      (error) => console.warn("Failed to register Pi RPC listeners", error),
      sessionRecovery(sessionId),
      recoveredEffectsFence(sessionId),
    );
    return workflow.dispose;
  }, [
    sessionId,
    cockpitSessionId,
    pendingPromptPreviewRef,
    compactionRequests,
    dispatch,
    setters,
    workspaceRoot,
  ]);
}
