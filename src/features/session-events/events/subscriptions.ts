import * as events from "../../../services/piRpcEvents";
import type { SessionEventSource } from "../application/index";

export const sessionEventSource: SessionEventSource = {
  handlePublicationAvailable: (handler, sid) => events.onPublicationAvailable(handler, sid),
  handleStatus: (handler, sid) => events.onPiRpcStatus(handler, sid),
  handleText: (handler, sid) => events.onPiRpcText(handler, sid),
  handleThinking: (handler, sid) => events.onPiRpcThinking(handler, sid),
  handleThinkingEnd: (handler, sid) => events.onPiRpcThinkingEnd(handler, sid),
  handleMessageEnd: (handler, sid) => events.onPiRpcMessageEnd(handler, sid),
  handleToolUse: (handler, sid) => events.onPiRpcToolUse(handler, sid),
  handleToolResult: (handler, sid) => events.onPiRpcToolResult(handler, sid),
  handleQuestion: (handler, sid) => events.onPiRpcQuestion(handler, sid),
  handleDone: (handler, sid) => events.onPiRpcDone(handler, sid),
  handleAgentStart: (handler, sid) => events.onPiRpcAgentStart(handler, sid),
  handleAgentEnd: (handler, sid) => events.onPiRpcAgentEnd(handler, sid),
  handleToolOutputUpdate: (handler, sid) => events.onPiRpcToolOutputUpdate(handler, sid),
  handleQueueUpdate: (handler, sid) => events.onPiRpcQueueUpdate(handler, sid),
  handleProgress: (handler, sid) => events.onPiRpcProgress(handler, sid),
  handleCompactionStart: (handler, sid) => events.onPiRpcCompactionStart(handler, sid),
  handleCompactionEnd: (handler, sid) => events.onPiRpcCompactionEnd(handler, sid),
  handleResponse: (handler, sid) => events.onPiRpcResponse(handler, sid),
  handleError: (handler, sid) => events.onPiRpcError(handler, sid),
  handleToolCallUpdate: (handler, sid) => events.onPiRpcToolCallUpdate(handler, sid),
  handleWorkspaceCommands: (handler, sid) => events.onPiRpcWorkspaceCommands(handler, sid),
};
