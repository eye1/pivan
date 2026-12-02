/**
 * Pi RPC event payload types.
 * Shared between the Rust Pi RPC integration, Tauri event listeners, and the PiHarnessPanel surface.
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

export interface PiRpcMessageEndPayload {
  sessionId: string;
  data?: unknown;
}

import type { PiRpcDiffPayload } from "./piRpcDiff";
import type { ToolLogOrigin } from "../shared/toolLogOrigin";

export interface PiRpcToolUsePayload {
  sessionId: string;
  cockpitSessionId?: number;
  id: string;
  name: string;
  input: unknown;
  /** Read path bound to the native worker's originating cwd, not UI selection. */
  filePath?: string;
}

export interface PiRpcToolResultPayload {
  sessionId: string;
  cockpitSessionId?: number;
  toolUseId: string;
  content: string;
  isError: boolean;
  durationMs?: number;
  diffPayload?: PiRpcDiffPayload;
  origin?: ToolLogOrigin;
  /** Native-validated estimated Bash file reads; parsed again before use. */
  inferredReads?: unknown;
}

export interface PiRpcFileEditingPayload {
  sessionId: string;
  cockpitSessionId: number;
  toolUseId: string;
  name: string;
  filePath: string;
}

export interface PiRpcFileEditedPayload {
  sessionId: string;
  cockpitSessionId: number;
  toolUseId: string;
  name: string;
  filePath: string;
  diffPayload: PiRpcDiffPayload;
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

export interface PiRpcCompactionStartPayload {
  sessionId: string;
  recoverySequence?: number;
  reason: string;
}

export interface PiRpcCompactionEndPayload {
  sessionId: string;
  recoverySequence?: number;
  reason: string;
  result?: unknown;
  aborted?: boolean;
  willRetry?: boolean;
  errorMessage?: string;
}

export interface PiRpcErrorPayload {
  sessionId: string;
  message: string;
  isContextOverflow?: boolean;
}

export interface PiRpcDonePayload {
  sessionId: string;
  aborted?: boolean;
}

export interface PiRpcAgentEndPayload {
  sessionId: string;
  willRetry?: boolean;
}

export interface PiRpcToolOutputUpdatePayload {
  sessionId: string;
  toolUseId: string;
  name?: string;
  input?: unknown;
  partialResult?: unknown;
}

export interface PiRpcProgressPayload {
  sessionId: string;
  measurement?: import("../shared/piResponseMeasurement").PiResponseMeasurement;
  eventType?: string;
  message?: string;
  steeringCount?: number;
  followUpCount?: number;
  attempt?: number;
  maxAttempts?: number;
  delayMs?: number;
  willRetry?: boolean;
}

export interface PiRpcResponsePayload {
  sessionId: string;
  command: string;
  data: unknown;
  success?: boolean;
  responseId?: unknown;
  error?: unknown;
}

export interface PiRpcWorkspaceCommandsPayload {
  sessionId: string;
  commands: Array<{ name: string; description: string; source: string }>;
}

export interface AvailableModel {
  provider: string;
  id: string;
  /** Presentation observation only, never authentication/readiness authority. */
  authMethod?: "subscription" | "oauth" | "api-key" | "unknown";
  reasoning?: boolean;
  thinkingLevelMap?: Record<string, string | null>;
  thinkingLevels?: string[];
  availableThinkingLevels?: string[];
  [key: string]: unknown;
}

export interface AvailableThinkingLevelsResponse {
  levels: string[];
}

/** Display-only picker scope, never a launch epic or persisted preference. */
export type PiResumeEpicFilter = { kind: "all" } | { kind: "epic"; epicId: string };

export interface PiResumeSessionSummary {
  id: string;
  path: string;
  label: string;
  timestamp: string;
  sortKey?: string;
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
