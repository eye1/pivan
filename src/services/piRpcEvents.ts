/**
 * Typed Tauri event subscriptions for pi-rpc events.
 * Wraps raw listen() calls behind the services layer so hooks never own Tauri transport.
 *
 * Each pi-rpc event type has one shared Tauri listener. React hooks register lightweight
 * session-scoped handlers that are routed by payload.sessionId inside this module.
 */
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  PiRpcStatusPayload,
  PiRpcTextPayload,
  PiRpcMessageEndPayload,
  PiRpcToolUsePayload,
  PiRpcToolResultPayload,
  PiRpcFileEditingPayload,
  PiRpcFileEditedPayload,
  PiRpcQuestionPayload,
  PiRpcCompactionStartPayload,
  PiRpcCompactionEndPayload,
  PiRpcErrorPayload,
  PiRpcDonePayload,
  PiRpcAgentEndPayload,
  PiRpcToolOutputUpdatePayload,
  PiRpcProgressPayload,
  PiRpcResponsePayload,
  PiRpcToolCallUpdatePayload,
  PiRpcWorkspaceCommandsPayload,
} from "../types/piRpc";

type PiRpcSessionPayload = { sessionId: string };
type PiRpcHandler<T extends PiRpcSessionPayload> = (payload: T) => void;

interface PiRpcHandlerRegistration<T extends PiRpcSessionPayload> {
  handler: PiRpcHandler<T>;
  sessionId?: string;
}

interface SharedPiRpcListener<T extends PiRpcSessionPayload> {
  eventName: string;
  registrations: Set<PiRpcHandlerRegistration<T>>;
  unlistenPromise: Promise<UnlistenFn> | null;
  unlisten: UnlistenFn | null;
}

const sharedListeners = new Map<string, SharedPiRpcListener<PiRpcSessionPayload>>();

/** JS-owned registry counts only; no handler, session or SDK/native metadata escapes. */
export function getPiRpcListenerCounts() {
  let handlerRegistrations = 0;
  for (const listener of sharedListeners.values()) {
    handlerRegistrations += listener.registrations.size;
  }
  return { sharedListeners: sharedListeners.size, handlerRegistrations };
}

function getSharedListener<T extends PiRpcSessionPayload>(
  eventName: string,
): SharedPiRpcListener<T> {
  let listener = sharedListeners.get(eventName) as SharedPiRpcListener<T> | undefined;
  if (!listener) {
    listener = {
      eventName,
      registrations: new Set(),
      unlistenPromise: null,
      unlisten: null,
    };
    sharedListeners.set(eventName, listener as SharedPiRpcListener<PiRpcSessionPayload>);
  }
  return listener;
}

function startSharedListener<T extends PiRpcSessionPayload>(listener: SharedPiRpcListener<T>) {
  if (listener.unlistenPromise) return listener.unlistenPromise;
  listener.unlistenPromise = listen<T>(listener.eventName, (event) => {
    const payload = event.payload;
    for (const registration of Array.from(listener.registrations)) {
      if (registration.sessionId && registration.sessionId !== payload.sessionId) continue;
      registration.handler(payload);
    }
  })
    .then((unlisten) => {
      listener.unlisten = unlisten;
      if (listener.registrations.size === 0) {
        unlisten();
        listener.unlisten = null;
        listener.unlistenPromise = null;
        sharedListeners.delete(listener.eventName);
      }
      return unlisten;
    })
    .catch((error: unknown) => {
      // Setup never returned cleanup: release session closures, not uncertain native effects.
      listener.registrations.clear();
      listener.unlistenPromise = null;
      if (sharedListeners.get(listener.eventName) === listener) {
        sharedListeners.delete(listener.eventName);
      }
      throw error;
    });
  return listener.unlistenPromise;
}

function subscribePiRpcEvent<T extends PiRpcSessionPayload>(
  eventName: string,
  handler: PiRpcHandler<T>,
  sessionId?: string,
): Promise<UnlistenFn> {
  const listener = getSharedListener<T>(eventName);
  const registration: PiRpcHandlerRegistration<T> = { handler, sessionId };
  listener.registrations.add(registration);
  const unlistenPromise = startSharedListener(listener);

  return unlistenPromise.then(() => () => {
    listener.registrations.delete(registration);
    if (listener.registrations.size > 0) return;
    listener.unlisten?.();
    listener.unlisten = null;
    listener.unlistenPromise = null;
    sharedListeners.delete(eventName);
  });
}

export function onPiRpcStatus(
  handler: (payload: PiRpcStatusPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcStatusPayload>("pi-rpc:status", handler, sessionId);
}

export function onPiRpcText(
  handler: (payload: PiRpcTextPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcTextPayload>("pi-rpc:text", handler, sessionId);
}

export function onPiRpcThinking(
  handler: (payload: PiRpcTextPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcTextPayload>("pi-rpc:thinking", handler, sessionId);
}

export function onPiRpcThinkingEnd(
  handler: (payload: { sessionId: string }) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<{ sessionId: string }>("pi-rpc:thinking-end", handler, sessionId);
}

export function onPiRpcMessageEnd(
  handler: (payload: PiRpcMessageEndPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcMessageEndPayload>("pi-rpc:message-end", handler, sessionId);
}

export function onPiRpcToolUse(
  handler: (payload: PiRpcToolUsePayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcToolUsePayload>("pi-rpc:tool-use", handler, sessionId);
}

export function onPiRpcToolResult(
  handler: (payload: PiRpcToolResultPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcToolResultPayload>("pi-rpc:tool-result", handler, sessionId);
}

export function onPiRpcFileEditing(
  handler: (payload: PiRpcFileEditingPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcFileEditingPayload>("pi-rpc:file-editing", handler, sessionId);
}

export function onPiRpcFileEdited(
  handler: (payload: PiRpcFileEditedPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcFileEditedPayload>("pi-rpc:file-edited", handler, sessionId);
}

export function onPiRpcToolCallUpdate(
  handler: (payload: PiRpcToolCallUpdatePayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcToolCallUpdatePayload>(
    "pi-rpc:toolcall-update",
    handler,
    sessionId,
  );
}

export function onPiRpcQuestion(
  handler: (payload: PiRpcQuestionPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcQuestionPayload>("pi-rpc:question", handler, sessionId);
}

export function onPiRpcDone(
  handler: (payload: PiRpcDonePayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcDonePayload>("pi-rpc:done", handler, sessionId);
}

export function onPiRpcAgentStart(
  handler: (payload: { sessionId: string; eventType?: "agent_start" | "turn_start" }) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<{ sessionId: string; eventType?: "agent_start" | "turn_start" }>(
    "pi-rpc:agent-start",
    handler,
    sessionId,
  );
}

export function onPiRpcAgentEnd(
  handler: (payload: PiRpcAgentEndPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcAgentEndPayload>("pi-rpc:agent-end", handler, sessionId);
}

export function onPiRpcToolOutputUpdate(
  handler: (payload: PiRpcToolOutputUpdatePayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcToolOutputUpdatePayload>(
    "pi-rpc:tool-output-update",
    handler,
    sessionId,
  );
}

export function onPiRpcQueueUpdate(
  handler: (payload: PiRpcProgressPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcProgressPayload>("pi-rpc:queue-update", handler, sessionId);
}

export function onPiRpcProgress(
  handler: (payload: PiRpcProgressPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcProgressPayload>("pi-rpc:progress", handler, sessionId);
}

export function onPiRpcCompactionStart(
  handler: (payload: PiRpcCompactionStartPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcCompactionStartPayload>(
    "pi-rpc:compaction-start",
    handler,
    sessionId,
  );
}

export function onPiRpcCompactionEnd(
  handler: (payload: PiRpcCompactionEndPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcCompactionEndPayload>(
    "pi-rpc:compaction-end",
    handler,
    sessionId,
  );
}

export function onPiRpcResponse(
  handler: (payload: PiRpcResponsePayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcResponsePayload>("pi-rpc:response", handler, sessionId);
}

export function onPiRpcError(
  handler: (payload: PiRpcErrorPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcErrorPayload>("pi-rpc:error", handler, sessionId);
}

export function onPiRpcWorkspaceCommands(
  handler: (payload: PiRpcWorkspaceCommandsPayload) => void,
  sessionId?: string,
): Promise<UnlistenFn> {
  return subscribePiRpcEvent<PiRpcWorkspaceCommandsPayload>(
    "pi-rpc:workspace-commands",
    handler,
    sessionId,
  );
}
