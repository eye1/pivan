/**
 * Pi RPC event payload types.
 * Shared between the Rust bridge, Tauri event listeners, and the PiHarnessPanel surface.
 */

export interface PiRpcStatusPayload {
  sessionId: string;
  status?: string;
  message?: string;
}

export interface PiRpcTextPayload {
  sessionId: string;
  delta: string;
}

export interface PiRpcToolUsePayload {
  sessionId: string;
  id: string;
  name: string;
  input: unknown;
  editDiff?: string;
}

export interface PiRpcToolResultPayload {
  sessionId: string;
  toolUseId: string;
  content: string;
  isError: boolean;
}

export interface PiRpcToolCallUpdatePayload {
  sessionId: string;
  id: string;
  name: string;
  input: string;
}

export interface PiRpcQuestionPayload {
  sessionId: string;
  id: string;
  method: string;
  title?: string;
  options?: string[];
  message?: string;
}

export interface PiRpcErrorPayload {
  sessionId: string;
  message: string;
}

export interface PiRpcDonePayload {
  sessionId: string;
}

export interface PiRpcResponsePayload {
  sessionId: string;
  command: string;
  data: unknown;
}

export interface PiRpcClaudeCommandsPayload {
  sessionId: string;
  commands: Array<{ name: string; description: string; source: string }>;
}

export interface AvailableModel {
  provider: string;
  id: string;
  [key: string]: unknown;
}

export interface QuestionParams {
  title?: string;
  options?: string[];
  message?: string;
}

export interface TreeEntry {
  id: string;
  parentId: string | null;
  type: string;
  role: string;
  text: string;
  timestamp?: string;
  isCurrent: boolean;
  isLeaf?: boolean;
  childCount?: number;
}
