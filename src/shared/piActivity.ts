import type { PiRpcDiffPayload } from "../types/piRpcDiff";
import type { ToolLogOrigin } from "./toolLogOrigin";
import type { InferredRead } from "./inferredReads";
import type { PiSessionSavedGrouping } from "./piSessionIdentity";

export interface PiSessionActivityRange {
  sessionId: string | null;
  stopMessageId: string | null;
  complete: boolean;
  startMs: number | null;
  endMs: number | null;
  activityCount: number;
}

export interface PiSessionHistory {
  savedEpicGrouping?: PiSessionSavedGrouping;
  sessionPath: string;
  entries: PiRpcActivityEntry[];
  operatorEntries?: PiRpcActivityEntry[];
  activityRange?: PiSessionActivityRange | null;
  savedSettings?: { model: { provider: string; id: string } | null; thinkingLevel: string | null };
}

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
      questionnaireAnswerKey?: string;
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
      diffPayload?: PiRpcDiffPayload;
      content: string;
      isError: boolean;
      ts: number;
      resultMeta?: string;
      exactResultBytes?: number;
      readSize?: ReadResultSizeMetadata;
      inferredReads?: InferredRead[];
      durationMs?: number;
      durationBasis?: "native-execution" | "observed";
      hydrateRef?: PiRpcActivityHydrateRef;
    };

export type PiRpcActivityEntry =
  | PiRpcHydratableActivityEntry
  | { type: "question"; id: string; method: string; label: string; options?: string[]; ts: number }
  | {
      type: "status";
      status: string;
      ts: number;
      debugOnly?: boolean;
      traceId?: string;
      delivery?: import("./piSessionDelivery").PiSessionDelivery;
    }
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
      toolInputDetailSource?: "command";
      readArguments?: { path?: string };
      meta?: string;
      originalType: string;
      hasLineBreak?: boolean;
      delivery?: import("./piSessionDelivery").PiSessionDelivery;
      debugOnly?: boolean;
      operatorKey?: string;
      questionnaireAnswerKey?: string;
      containsQuestionnaire?: true;
      /** Forms this reply settled with the answered mark, which compaction would otherwise drop. */
      answeredKeys?: string[];
      initialPrompt?: PiInitialPromptContext;
      ts: number;
      assistantMessage?: PiRpcAssistantMessageBoundary;
      hydrateRef?: PiRpcActivityHydrateRef;
      hydrateStatus?: "loading" | "loaded" | "error";
      hydrateConsumers?: string[];
      hydrateRequestId?: string;
      hydrateError?: string;
      hydratedEntry?: PiRpcHydratableActivityEntry;
      toolUseId?: string;
      toolName?: string;
      filePath?: string;
      isError?: boolean;
      resultMeta?: string;
      exactResultBytes?: number;
      readSize?: ReadResultSizeMetadata;
      inferredReads?: InferredRead[];
      durationMs?: number;
      durationBasis?: "native-execution" | "observed";
    };
