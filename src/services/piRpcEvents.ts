/**
 * Typed Tauri event subscriptions for pi-rpc events.
 * Wraps raw listen() calls behind the services layer so hooks never own Tauri transport.
 */
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  PiRpcStatusPayload,
  PiRpcTextPayload,
  PiRpcToolUsePayload,
  PiRpcToolResultPayload,
  PiRpcFileEditingPayload,
  PiRpcFileEditedPayload,
  PiRpcQuestionPayload,
  PiRpcCompactionStartPayload,
  PiRpcCompactionEndPayload,
  PiRpcErrorPayload,
  PiRpcDonePayload,
  PiRpcResponsePayload,
  PiRpcToolCallUpdatePayload,
  PiRpcWorkspaceCommandsPayload,
} from "../types/piRpc";

export function onPiRpcStatus(handler: (payload: PiRpcStatusPayload) => void): Promise<UnlistenFn> {
  return listen<PiRpcStatusPayload>("pi-rpc:status", (e) => handler(e.payload));
}

export function onPiRpcText(handler: (payload: PiRpcTextPayload) => void): Promise<UnlistenFn> {
  return listen<PiRpcTextPayload>("pi-rpc:text", (e) => handler(e.payload));
}

export function onPiRpcThinking(handler: (payload: PiRpcTextPayload) => void): Promise<UnlistenFn> {
  return listen<PiRpcTextPayload>("pi-rpc:thinking", (e) => handler(e.payload));
}

export function onPiRpcThinkingEnd(
  handler: (payload: { sessionId: string }) => void,
): Promise<UnlistenFn> {
  return listen<{ sessionId: string }>("pi-rpc:thinking-end", (e) => handler(e.payload));
}

export function onPiRpcMessageEnd(
  handler: (payload: { sessionId: string }) => void,
): Promise<UnlistenFn> {
  return listen<{ sessionId: string }>("pi-rpc:message-end", (e) => handler(e.payload));
}

export function onPiRpcToolUse(
  handler: (payload: PiRpcToolUsePayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcToolUsePayload>("pi-rpc:tool-use", (e) => handler(e.payload));
}

export function onPiRpcToolResult(
  handler: (payload: PiRpcToolResultPayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcToolResultPayload>("pi-rpc:tool-result", (e) => handler(e.payload));
}

export function onPiRpcFileEditing(
  handler: (payload: PiRpcFileEditingPayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcFileEditingPayload>("pi-rpc:file-editing", (e) => handler(e.payload));
}

export function onPiRpcFileEdited(
  handler: (payload: PiRpcFileEditedPayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcFileEditedPayload>("pi-rpc:file-edited", (e) => handler(e.payload));
}

export function onPiRpcToolCallUpdate(
  handler: (payload: PiRpcToolCallUpdatePayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcToolCallUpdatePayload>("pi-rpc:toolcall-update", (e) => handler(e.payload));
}

export function onPiRpcQuestion(
  handler: (payload: PiRpcQuestionPayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcQuestionPayload>("pi-rpc:question", (e) => handler(e.payload));
}

export function onPiRpcDone(handler: (payload: PiRpcDonePayload) => void): Promise<UnlistenFn> {
  return listen<PiRpcDonePayload>("pi-rpc:done", (e) => handler(e.payload));
}

export function onPiRpcCompactionStart(
  handler: (payload: PiRpcCompactionStartPayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcCompactionStartPayload>("pi-rpc:compaction-start", (e) => handler(e.payload));
}

export function onPiRpcCompactionEnd(
  handler: (payload: PiRpcCompactionEndPayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcCompactionEndPayload>("pi-rpc:compaction-end", (e) => handler(e.payload));
}

export function onPiRpcResponse(
  handler: (payload: PiRpcResponsePayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcResponsePayload>("pi-rpc:response", (e) => handler(e.payload));
}

export function onPiRpcError(handler: (payload: PiRpcErrorPayload) => void): Promise<UnlistenFn> {
  return listen<PiRpcErrorPayload>("pi-rpc:error", (e) => handler(e.payload));
}

export function onPiRpcWorkspaceCommands(
  handler: (payload: PiRpcWorkspaceCommandsPayload) => void,
): Promise<UnlistenFn> {
  return listen<PiRpcWorkspaceCommandsPayload>("pi-rpc:workspace-commands", (e) =>
    handler(e.payload),
  );
}
