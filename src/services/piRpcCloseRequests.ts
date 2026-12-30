import { invoke, listen } from "./nativeTransport";
import { invalidatePiSessionMutation, serializeSessionMutation } from "./piRpcMutations";

export type PiCloseRequest = {
  sessionId: string;
  requestId: string;
  fallbackSessionId?: string;
};

export function listenPiCloseRequested(onRequest: (request: PiCloseRequest) => void) {
  return listen<PiCloseRequest>("pi-rpc:close-requested", ({ payload }) => onRequest(payload));
}

export function piRpcReplyToCloseRequest(
  { sessionId, requestId }: PiCloseRequest,
  hasUnsentInput: () => boolean,
): Promise<boolean> {
  return serializeSessionMutation(sessionId, async () => {
    const closed = await invoke<boolean>("pi_rpc_close_session", {
      sessionId,
      reply: { requestId, composerHasInput: hasUnsentInput() },
    });
    if (closed) invalidatePiSessionMutation(sessionId);
    return closed;
  });
}
