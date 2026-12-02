import type { PiRpcDiffPayload } from "../types/piRpcDiff";
import type { ToolLogOrigin } from "./toolLogOrigin";
import type { InferredRead } from "./inferredReads";

/** Complete applicable activity bounds, not phase coverage or the retained display window. */
export interface PiSessionActivityRange {
  sessionId: string | null;
  stopMessageId: string | null;
  complete: boolean;
  startMs: number | null;
  endMs: number | null;
  activityCount: number;
}

/** Additive producer contract; older producers may omit the complete range. */
export interface PiSessionHistory {
  /** Native exact-history display fact only; never task/launch authority. */
  savedEpicGrouping?: {
    workspaceRoot: string;
    epicId: string | null;
    displayType?: import("./piSessionIdentity").PiSessionDisplayType;
  };
  sessionPath: string;
  entries: PiRpcActivityEntry[];
  editEntries?: PiRpcActivityEntry[];
  /** Compact saved-user references preceding the bounded recent output tail. */
  operatorEntries?: PiRpcActivityEntry[];
  activityRange?: PiSessionActivityRange | null;
  savedSettings?: { model: { provider: string; id: string } | null; thinkingLevel: string | null };
}

/** Live-only frontend receipt of confirmed execution, never reconstructed from transcript timing. */
export interface PiToolExecution {
  toolId: string;
  name: string;
  startedAt: number;
}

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

interface PiInitialPromptContext {
  source: "kanban-dispatcher" | "manual";
  runId?: string;
  taskPath?: string;
  cockpitSessionId?: number;
}

export type PiRpcHydratableActivityEntry =
  | {
      type: "user-input";
      traceId?: string;
      text: string;
      imageCount?: number;
      ts: number;
      hydrateRef?: PiRpcActivityHydrateRef;
      operatorKey?: string;
    }
  | (PiInitialPromptContext & {
      type: "initial-prompt";
      traceId?: string;
      text: string;
      ts: number;
      hydrateRef?: PiRpcActivityHydrateRef;
      operatorKey?: string;
    })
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
      origin?: ToolLogOrigin;
      id: string;
      name: string;
      input: unknown;
      ts: number;
      startedAt?: number;
      hydrateRef?: PiRpcActivityHydrateRef;
    }
  | {
      type: "tool-result";
      origin?: ToolLogOrigin;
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
      /** Estimated Bash file reads; never exact read bytes or returned output size. */
      inferredReads?: InferredRead[];
      durationMs?: number;
      durationBasis?: "native-execution" | "observed";
      hydrateRef?: PiRpcActivityHydrateRef;
    };

export type PiRpcActivityEntry =
  | PiRpcHydratableActivityEntry
  | { type: "question"; id: string; method: string; label: string; options?: string[]; ts: number }
  | { type: "status"; status: string; ts: number }
  | {
      type: "tool-call-streaming";
      origin?: ToolLogOrigin;
      id: string;
      name: string;
      partialArgs: string;
      ts: number;
      startedAt?: number;
    }
  | {
      type: "tool-output-streaming";
      origin?: ToolLogOrigin;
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
      origin?: ToolLogOrigin;
      traceId?: string;
      id: string;
      title: string;
      detail?: string;
      /** Frontend compaction provenance: detail is the complete string command, not a fallback. */
      toolInputDetailSource?: "command";
      /** Known read scalars survive compaction; absent legacy values stay unknown. */
      readArguments?: import("./piToolEvidence").ReadArguments;
      meta?: string;
      originalType: string;
      /** Full displayed operator-text SHA-256; never a preview/timestamp identity. */
      operatorKey?: string;
      initialPrompt?: PiInitialPromptContext;
      ts: number;
      assistantMessage?: PiRpcAssistantMessageBoundary;
      hydrateRef?: PiRpcActivityHydrateRef;
      hydrateStatus?: "loading" | "loaded" | "error";
      /** Transient disclosure leases; originals are released after the last consumer leaves. */
      hydrateConsumers?: string[];
      hydrateRequestId?: string;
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
      inferredReads?: InferredRead[];
      durationMs?: number;
      durationBasis?: "native-execution" | "observed";
    };
