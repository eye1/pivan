import { useCallback, useEffect, useRef, useState } from "react";
import { shallowEqual } from "react-redux";
import { useAppSelector } from "../../../store/hooks";
import type { RootState } from "../../../store/store";
import {
  findSavedConversationPath,
  resolveForkConfirmationKind,
  type ForkConfirmationKind,
} from "../domain/forkConfirmation";

interface PendingFork {
  kind: ForkConfirmationKind;
  entryId: string;
  /** Originating RPC session, connection and transcript when the entry was chosen. */
  context: string;
}

/**
 * Gates a fork behind a consequence confirmation when the originating registered
 * session is task-related. Ordinary sessions fork immediately. A confirmation is
 * bound to its originating context and is dropped, never retargeted, if that changes.
 */
export function usePiForkConfirmation({
  rpcSessionId,
  cockpitSessionId,
  connection,
  transcript,
  onFork,
}: {
  rpcSessionId: string;
  cockpitSessionId?: number | null;
  connection?: number | string;
  transcript?: string | null;
  onFork: (entryId: string) => void;
}) {
  const kind = useAppSelector((s: RootState) => {
    const taskPath =
      cockpitSessionId == null
        ? null
        : (s.sessions.byId[cockpitSessionId]?.taskPath ??
          s.harness.piRpcSessionContextByCockpitId?.[cockpitSessionId]?.taskPath ??
          null);
    return resolveForkConfirmationKind({
      launchIdentity:
        cockpitSessionId == null
          ? null
          : (s.harness.piRpcSessionLaunchIdentityByCockpitId?.[cockpitSessionId] ?? null),
      hasCreationChannel: Boolean(s.sessions.taskCreationByRpcId?.[rpcSessionId]?.capable),
      taskPath,
      savedConversationPath: findSavedConversationPath(s.workspace.summary, taskPath),
    });
  }, shallowEqual);
  const context = `${rpcSessionId}|${connection ?? ""}|${transcript ?? ""}`;
  const [pending, setPendingState] = useState<PendingFork | null>(null);
  const pendingRef = useRef<PendingFork | null>(null);
  const setPending = useCallback((next: PendingFork | null) => {
    pendingRef.current = next;
    setPendingState(next);
  }, []);

  useEffect(() => {
    if (pendingRef.current && pendingRef.current.context !== context) setPending(null);
  }, [context, setPending]);
  useEffect(() => () => setPending(null), [setPending]);

  const request = (entryId: string) => {
    if (pendingRef.current) return;
    if (!kind) onFork(entryId);
    else setPending({ kind, entryId, context });
  };
  const confirm = () => {
    const current = pendingRef.current;
    if (!current) return;
    setPending(null);
    if (current.context === context) onFork(current.entryId);
  };
  const cancel = useCallback(() => setPending(null), [setPending]);

  /** Reads the latest value synchronously: the picker closes in the same click that requests. */
  const isPending = () => pendingRef.current !== null;

  return { pending, request, confirm, cancel, isPending };
}
