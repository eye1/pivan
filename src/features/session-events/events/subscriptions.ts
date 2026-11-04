import * as events from "../../../services/piRpcEvents";
import { profileUiEventHandler } from "../../../lib/uiResponsivenessProfiler";
import type { SessionEventSource } from "../application/index";

/** Keep transport session filtering and profiling outside policy. */
export const sessionEventSource: SessionEventSource = {
  handlePublicationAvailable: (handler, sid) => events.onPublicationAvailable(handler, sid),
  handleStatus: (handler, sid) =>
    events.onPiRpcStatus(
      (payload) => profileUiEventHandler("pi-rpc", "status", () => handler(payload)),
      sid,
    ),
  handleText: (handler, sid) =>
    events.onPiRpcText(
      (payload) => profileUiEventHandler("pi-rpc", "text", () => handler(payload)),
      sid,
    ),
  handleThinking: (handler, sid) =>
    events.onPiRpcThinking(
      (payload) => profileUiEventHandler("pi-rpc", "thinking", () => handler(payload)),
      sid,
    ),
  handleThinkingEnd: (handler, sid) =>
    events.onPiRpcThinkingEnd(
      (payload) => profileUiEventHandler("pi-rpc", "thinking-end", () => handler(payload)),
      sid,
    ),
  handleMessageEnd: (handler, sid) =>
    events.onPiRpcMessageEnd(
      (payload) => profileUiEventHandler("pi-rpc", "message-end", () => handler(payload)),
      sid,
    ),
  handleToolUse: (handler, sid) =>
    events.onPiRpcToolUse(
      (payload) =>
        profileUiEventHandler("pi-rpc", "tool-use", () => handler(payload), {
          toolName: payload.name,
        }),
      sid,
    ),
  handleToolResult: (handler, sid) =>
    events.onPiRpcToolResult(
      (payload) =>
        profileUiEventHandler("pi-rpc", "tool-result", () => handler(payload), {
          isError: payload.isError,
        }),
      sid,
    ),
  handleFileEditing: (handler, sid) =>
    events.onPiRpcFileEditing(
      (payload) => profileUiEventHandler("pi-rpc", "file-editing", () => handler(payload)),
      sid,
    ),
  handleFileEdited: (handler, sid) =>
    events.onPiRpcFileEdited(
      (payload) =>
        profileUiEventHandler("pi-rpc", "file-edited", () => handler(payload), {
          hasDiff: Boolean(payload.diffPayload),
        }),
      sid,
    ),
  handleQuestion: (handler, sid) =>
    events.onPiRpcQuestion(
      (payload) => profileUiEventHandler("pi-rpc", "question", () => handler(payload)),
      sid,
    ),
  handleDone: (handler, sid) =>
    events.onPiRpcDone(
      (payload) => profileUiEventHandler("pi-rpc", "done", () => handler(payload)),
      sid,
    ),
  handleAgentStart: (handler, sid) =>
    events.onPiRpcAgentStart(
      (payload) => profileUiEventHandler("pi-rpc", "agent-start", () => handler(payload)),
      sid,
    ),
  handleAgentEnd: (handler, sid) =>
    events.onPiRpcAgentEnd(
      (payload) => profileUiEventHandler("pi-rpc", "agent-end", () => handler(payload)),
      sid,
    ),
  handleToolOutputUpdate: (handler, sid) =>
    events.onPiRpcToolOutputUpdate(
      (payload) => profileUiEventHandler("pi-rpc", "tool-output-update", () => handler(payload)),
      sid,
    ),
  handleQueueUpdate: (handler, sid) =>
    events.onPiRpcQueueUpdate(
      (payload) => profileUiEventHandler("pi-rpc", "queue-update", () => handler(payload)),
      sid,
    ),
  handleProgress: (handler, sid) =>
    events.onPiRpcProgress(
      (payload) => profileUiEventHandler("pi-rpc", "progress", () => handler(payload)),
      sid,
    ),
  handleCompactionStart: (handler, sid) =>
    events.onPiRpcCompactionStart(
      (payload) =>
        profileUiEventHandler("pi-rpc", "compaction-start", () => handler(payload), {
          reason: payload.reason,
        }),
      sid,
    ),
  handleCompactionEnd: (handler, sid) =>
    events.onPiRpcCompactionEnd(
      (payload) =>
        profileUiEventHandler("pi-rpc", "compaction-end", () => handler(payload), {
          reason: payload.reason,
          aborted: payload.aborted,
        }),
      sid,
    ),
  handleResponse: (handler, sid) =>
    events.onPiRpcResponse(
      (payload) => profileUiEventHandler("pi-rpc", "response", () => handler(payload)),
      sid,
    ),
  handleError: (handler, sid) =>
    events.onPiRpcError(
      (payload) =>
        profileUiEventHandler("pi-rpc", "error", () => handler(payload), {
          isContextOverflow: payload.isContextOverflow,
        }),
      sid,
    ),
  handleToolCallUpdate: (handler, sid) =>
    events.onPiRpcToolCallUpdate(
      (payload) =>
        profileUiEventHandler("pi-rpc", "toolcall-update", () => handler(payload), {
          toolName: payload.name,
        }),
      sid,
    ),
  handleWorkspaceCommands: (handler, sid) =>
    events.onPiRpcWorkspaceCommands(
      (payload) => profileUiEventHandler("pi-rpc", "workspace-commands", () => handler(payload)),
      sid,
    ),
};
