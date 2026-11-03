import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { sendPiContextRead } from "../../../services/piRpcRefresh";
import {
  onPiRpcResponse,
  onPiRpcAgentStart,
  onPiRpcText,
  onPiRpcThinking,
  onPiRpcToolUse,
  onPiRpcMessageEnd,
  onPiRpcToolResult,
  onPiRpcDone,
  onPiRpcCompactionStart,
  onPiRpcCompactionEnd,
  onPiRpcError,
} from "../../../services/piRpcEvents";
import { createContextSnapshot } from "../application/contextSnapshot";
import { contextCompositionReceived } from "../state/piRpcSlice";

/** Visibility owns reads; the existing session slice owns only compact projected facts. */
export function useContextComposition(sessionId: string | null, visible: boolean) {
  const dispatch = useAppDispatch();
  const connected = useAppSelector((s) =>
    sessionId ? s.piRpc.sessions[sessionId]?.isConnected : false,
  );
  const connectionGeneration = useAppSelector((s) =>
    sessionId ? s.piRpc.sessions[sessionId]?.connectionGeneration : undefined,
  );
  const contextGeneration = useAppSelector((s) =>
    sessionId ? s.piRpc.sessions[sessionId]?.contextGeneration : undefined,
  );
  const restoring = useAppSelector((s) =>
    sessionId ? s.piRpc.sessions[sessionId]?.isRestoringSession : false,
  );
  const sample = useAppSelector((s) =>
    sessionId ? s.piRpc.sessions[sessionId]?.contextComposition : undefined,
  );
  useEffect(() => {
    if (!sessionId || !connected || !visible || restoring) return;
    let disposed = false;
    const unlisten: (() => void)[] = [];
    const controller = createContextSnapshot({
      send: (command, id) => sendPiContextRead(sessionId, command, id),
      publish: (value) =>
        dispatch(
          contextCompositionReceived({ sessionId, connectionGeneration, contextGeneration, value }),
        ),
      requestId: () => `context-${crypto.randomUUID()}`,
      now: Date.now,
      timeout: (callback, delay) => setTimeout(callback, delay),
      clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    });
    const refresh = () => {
      if (!document.hidden) controller.refresh();
    };
    const invalidate = () => controller.invalidate();
    const visibility = () => (document.hidden ? controller.suspend() : refresh());
    const subscriptions = [
      onPiRpcResponse((payload) => {
        if (document.hidden) {
          controller.suspend();
          return;
        }
        controller.response(payload);
        if (
          payload.success !== false &&
          [
            "set_model",
            "cycle_model",
            "new_session",
            "switch_session",
            "resume_session",
            "fork",
            "clone",
            "compact",
            "bash",
          ].includes(payload.command)
        )
          refresh();
      }, sessionId),
      onPiRpcAgentStart(invalidate, sessionId),
      onPiRpcText(invalidate, sessionId),
      onPiRpcThinking(invalidate, sessionId),
      onPiRpcToolUse(invalidate, sessionId),
      onPiRpcCompactionStart(invalidate, sessionId),
      onPiRpcError(invalidate, sessionId),
      onPiRpcMessageEnd(refresh, sessionId),
      onPiRpcToolResult(refresh, sessionId),
      onPiRpcDone(refresh, sessionId),
      onPiRpcCompactionEnd(refresh, sessionId),
    ];
    void Promise.all(
      subscriptions.map((subscription) =>
        subscription.then((stop) => {
          if (disposed) stop();
          else unlisten.push(stop);
        }),
      ),
    )
      .then(() => {
        if (!disposed && !document.hidden) refresh();
      })
      .catch(() => {
        if (disposed) return;
        disposed = true;
        controller.dispose();
        dispatch(
          contextCompositionReceived({
            sessionId,
            connectionGeneration,
            contextGeneration,
            value: { state: "unavailable", reason: "listener-unavailable" },
          }),
        );
        unlisten.splice(0).forEach((stop) => stop());
      });
    document.addEventListener("visibilitychange", visibility);
    return () => {
      disposed = true;
      controller.dispose();
      document.removeEventListener("visibilitychange", visibility);
      unlisten.splice(0).forEach((stop) => stop());
    };
  }, [sessionId, connected, connectionGeneration, contextGeneration, dispatch, visible, restoring]);
  return connected && !restoring ? sample : undefined;
}
