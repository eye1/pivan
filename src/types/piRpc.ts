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

import type { BridgeDiffPayload } from "../types";

export interface PiRpcToolUsePayload {
  sessionId: string;
  bridgeSessionId?: number;
  id: string;
  name: string;
  input: unknown;
}

export interface PiRpcToolResultPayload {
  sessionId: string;
  bridgeSessionId?: number;
  toolUseId: string;
  content: string;
  isError: boolean;
  diffPayload?: BridgeDiffPayload;
}

export interface PiRpcFileEditingPayload {
  sessionId: string;
  bridgeSessionId: number;
  toolUseId: string;
  name: string;
  filePath: string;
}

export interface PiRpcFileEditedPayload {
  sessionId: string;
  bridgeSessionId: number;
  toolUseId: string;
  name: string;
  filePath: string;
  diffPayload: BridgeDiffPayload;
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
