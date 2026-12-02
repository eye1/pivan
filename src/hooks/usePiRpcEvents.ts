import { useEffect, useMemo, useRef, useState } from "react";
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

export function usePiRpcEvents(
  sessionId: string,
  cockpitSessionId: number | null,
  dispatch: AppDispatch,
  setters: PiRpcEventSetters,
  workspaceRoot?: string | null,
  onResponseListenerReady?: () => void,
  compactionRequests?: CompactionRequestTracker,
) {
  const memory = useRef(createSessionEventMemory());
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

  const allCommands = useMemo(
    () => mergeCommands(builtins, rpcCommands, workspaceCommands),
    [builtins, rpcCommands, workspaceCommands],
  );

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
  }, [sessionId, cockpitSessionId, compactionRequests, dispatch, setters, workspaceRoot]);
}
