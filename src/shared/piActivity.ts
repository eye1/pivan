import type { PiRpcDiffPayload } from "../types/piRpcDiff";
import type { ToolTimingObservation } from "./toolTiming";

export interface ReadResultSizeMetadata {
  lines: number;
  chars: number;
  bytes: number;
  label: string;
}

export interface PiRpcActivityHydrateRef {
  sessionPath: string;
  lineNumber?: number;
  messageId?: string;
  blockIndex?: number;
  toolUseId?: string;
}

interface PiRpcAssistantMessageBoundary {
  finalized: boolean;
  messageId?: string;
}

export type PiRpcHydratableActivityEntry =
  | {
      type: "text";
      /** Frontend retention identity; never a wire/storage identifier. */
      traceId?: string;
      delta: string;
      ts: number;
      hydrateRef?: PiRpcActivityHydrateRef;
      assistantMessage?: PiRpcAssistantMessageBoundary;
    }
  | {
      type: "thinking";
      traceId?: string;
      delta: string;
      ts: number;
      complete?: boolean;
      hydrateRef?: PiRpcActivityHydrateRef;
      assistantMessage?: PiRpcAssistantMessageBoundary;
    }
  | {
      type: "tool-use";
      id: string;
      name: string;
      input: unknown;
      ts: number;
      startedAt?: number;
      timing?: ToolTimingObservation;
      hydrateRef?: PiRpcActivityHydrateRef;
    }
  | {
      type: "tool-result";
      toolUseId: string;
      toolName?: string;
      filePath?: string;
      diffRecordId?: string;
      diffPayload?: PiRpcDiffPayload;
      content: string;
      isError: boolean;
      ts: number;
      resultMeta?: string;
      exactResultBytes?: number;
      readSize?: ReadResultSizeMetadata;
      /** Legacy combined pending duration; not phase evidence. */
      durationMs?: number;
      timing?: ToolTimingObservation;
      hydrateRef?: PiRpcActivityHydrateRef;
    };

export type PiRpcActivityEntry =
  | PiRpcHydratableActivityEntry
  | { type: "question"; id: string; method: string; label: string; options?: string[]; ts: number }
  | { type: "user-input"; text: string; ts: number }
  | {
      type: "initial-prompt";
      text: string;
      ts: number;
      source: "kanban-dispatcher" | "manual";
      runId?: string;
      taskPath?: string;
      cockpitSessionId?: number;
    }
  | { type: "status"; status: string; ts: number }
  | {
      type: "tool-call-streaming";
      id: string;
      name: string;
      partialArgs: string;
      ts: number;
      startedAt?: number;
      timing?: ToolTimingObservation;
    }
  | {
      type: "tool-output-streaming";
      toolUseId: string;
      toolName?: string;
      content: string;
      // Only present during proven empty partials; bounded last meaningful Session preview.
      // Empty string means no output body yet. Diagnostics always read content.
      sessionContent?: string;
      ts: number;
      startedAt?: number;
    }
  | {
      type: "compact";
      traceId?: string;
      id: string;
      title: string;
      detail?: string;
      meta?: string;
      originalType: string;
      ts: number;
      assistantMessage?: PiRpcAssistantMessageBoundary;
      hydrateRef?: PiRpcActivityHydrateRef;
      hydrateStatus?: "loading" | "loaded" | "error";
      hydrateError?: string;
      hydratedEntry?: PiRpcHydratableActivityEntry;
      toolUseId?: string;
      toolName?: string;
      filePath?: string;
      diffRecordId?: string;
      isError?: boolean;
      resultMeta?: string;
      exactResultBytes?: number;
      readSize?: ReadResultSizeMetadata;
      durationMs?: number;
      timing?: ToolTimingObservation;
    };
