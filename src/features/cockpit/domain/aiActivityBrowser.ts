import { aiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import type { PiRpcActivityEntry, PiRpcActivityHydrateRef } from "../../../shared/piActivity";
import {
  classifyCockpitAiToolName,
  type CockpitAiToolGroup,
} from "../../../shared/cockpitAiToolGroups";
import { toolKeyFromCompact } from "../../../shared/piToolIdentity";
import { normalizeToolDurationMs } from "../../../shared/piRpcActivityLog";

export type AiActivityCategory = "assistant" | "thinking" | "tool" | "operator";
export type AiActivityMessageCategory = Exclude<AiActivityCategory, "tool">;

interface AiActivityMessageItem {
  kind: "message";
  category: "assistant" | "thinking" | "operator";
  id: string;
  label: string;
  body: string;
  preview: string;
  ts: number;
  isCompacted: boolean;
  hasCompleteAssistantBody?: boolean;
  diagnostic?: boolean;
  compactId?: string;
  hydrateRef?: PiRpcActivityHydrateRef;
  originalType?: string;
}

export interface AiActivityToolCallItem {
  kind: "tool";
  category: "tool";
  id: string;
  name: string;
  label: string;
  summary: string;
  ts: number;
  status: "running" | "done" | "error";
  filePath: string | null;
  input: unknown;
  inputPreview: string;
  resultPreview: string;
  recordedDuration?: RecordedToolDuration;
  inputEntry?: Extract<PiRpcActivityEntry, { type: "tool-use" }>;
  resultEntry?: Extract<PiRpcActivityEntry, { type: "tool-result" }>;
  streamingEntry?: Extract<PiRpcActivityEntry, { type: "tool-call-streaming" }>;
  outputStreamingEntry?: Extract<PiRpcActivityEntry, { type: "tool-output-streaming" }>;
  inputCompactEntry?: Extract<PiRpcActivityEntry, { type: "compact" }>;
  resultCompactEntry?: Extract<PiRpcActivityEntry, { type: "compact" }>;
}

export type AiActivityBrowserItem = AiActivityMessageItem | AiActivityToolCallItem;

export function compactIdsForAiInspection(
  isInspectingActivity: boolean,
  item: AiActivityBrowserItem | null,
): string[] {
  if (!isInspectingActivity || !item) return [];
  if (item.kind === "tool") {
    return [item.inputCompactEntry?.id, item.resultCompactEntry?.id].filter((id): id is string =>
      Boolean(id),
    );
  }
  return item.compactId ? [item.compactId] : [];
}

export interface AiActivityBrowserModel {
  items: AiActivityBrowserItem[];
  counts: Record<AiActivityCategory, number>;
  toolGroupCounts: Record<CockpitAiToolGroup, number>;
  toolCalls: AiActivityToolCallItem[];
}

type CompactEntry = Extract<PiRpcActivityEntry, { type: "compact" }>;
type ToolUseEntry = Extract<PiRpcActivityEntry, { type: "tool-use" }>;
type ToolResultEntry = Extract<PiRpcActivityEntry, { type: "tool-result" }>;
type StreamingToolEntry = Extract<PiRpcActivityEntry, { type: "tool-call-streaming" }>;

interface RecordedToolDuration {
  durationMs: number;
  basis: "native-execution" | "observed";
}

interface ToolAccumulator {
  recordedDuration?: RecordedToolDuration;
  id: string;
  name: string;
  ts: number;
  input: unknown;
  inputEntry?: ToolUseEntry;
  resultEntry?: ToolResultEntry;
  streamingEntry?: StreamingToolEntry;
  outputStreamingEntry?: Extract<PiRpcActivityEntry, { type: "tool-output-streaming" }>;
  inputCompactEntry?: CompactEntry;
  resultCompactEntry?: CompactEntry;
}

function previewText(value: string, maxChars = 420): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}

function toolInputPath(input: unknown): string | null {
  const raw = input as Record<string, unknown> | null | undefined;
  const path = raw?.file_path ?? raw?.path;
  return typeof path === "string" && path.trim() ? path : null;
}

function compactToolName(entry: CompactEntry): string {
  if (entry.toolName) return entry.toolName;
  if (entry.title.startsWith("Tool: ")) return entry.title.slice("Tool: ".length);
  if (entry.title.startsWith("Result: ")) return entry.title.slice("Result: ".length);
  return entry.title;
}

function toolInputSummary(name: string, input: unknown, fallback?: string): string {
  const raw = input as Record<string, unknown> | null | undefined;
  const path = toolInputPath(input);
  if (path) return path;
  const command = raw?.command;
  if (typeof command === "string" && command.trim()) return command;
  if (fallback?.trim()) return fallback;
  if (name.toLowerCase() === "bash") return "shell command";
  try {
    return previewText(JSON.stringify(input ?? {}), 180);
  } catch {
    return "tool input";
  }
}

function formatInputPreview(name: string, input: unknown, fallback?: string): string {
  const raw = input as Record<string, unknown> | null | undefined;
  const command = raw?.command;
  if (typeof command === "string" && command.trim()) return command;
  if (fallback?.trim()) return fallback;
  if (name.toLowerCase() === "bash") return toolInputSummary(name, input, fallback);
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return String(input ?? "");
  }
}

function resultPreview(result?: ToolResultEntry, compact?: CompactEntry): string {
  if (result) {
    const value = result.resultMeta ?? result.content ?? (result.isError ? "error" : "completed");
    return previewText(value, 240);
  }
  if (compact) {
    if (compact.filePath)
      return previewText(compact.resultMeta ?? compact.meta ?? compact.detail ?? "", 240);
    return previewText(
      compact.detail?.trim() ? compact.detail : "(No output preview retained)",
      240,
    );
  }
  return "Still running";
}

function messageFromEntry(entry: PiRpcActivityEntry, index: number): AiActivityMessageItem | null {
  if (
    (entry.type === "status" || (entry.type === "compact" && entry.originalType === "status")) &&
    entry.debugOnly
  ) {
    const body = entry.type === "status" ? entry.status : (entry.detail ?? entry.title);
    return {
      kind: "message",
      category: "assistant",
      id: `connection-diagnostic:${entry.traceId ?? `${entry.ts}:${index}`}`,
      label: "Connection diagnostic",
      body,
      preview: previewText(body),
      ts: entry.ts,
      diagnostic: true,
      isCompacted: false,
    };
  }
  if (
    entry.type === "user-input" ||
    entry.type === "initial-prompt" ||
    (entry.type === "compact" &&
      (entry.originalType === "user-input" || entry.originalType === "initial-prompt"))
  ) {
    const isCompacted = entry.type === "compact";
    const hydrated = isCompacted ? entry.hydratedEntry : undefined;
    const original =
      hydrated?.type === "user-input" || hydrated?.type === "initial-prompt" ? hydrated : undefined;
    const body = isCompacted ? (original?.text ?? entry.detail ?? entry.title) : entry.text;
    return {
      kind: "message",
      category: "operator",
      id: entry.traceId
        ? `operator:${entry.traceId}`
        : isCompacted
          ? `operator:compact:${entry.id}:${index}`
          : `operator:${entry.ts}:${index}`,
      label: "Operator message",
      body,
      preview: previewText(body),
      ts: entry.ts,
      isCompacted: isCompacted && !original,
      originalType: isCompacted ? entry.originalType : entry.type,
      ...(isCompacted ? { compactId: entry.id, hydrateRef: entry.hydrateRef } : {}),
    };
  }
  if (entry.type === "text") {
    return {
      kind: "message",
      category: "assistant",
      id: aiActivityMessageTarget(entry)?.itemId ?? `assistant:${entry.ts}:${index}`,
      label: "Assistant",
      body: entry.delta,
      preview: previewText(entry.delta),
      ts: entry.ts,
      isCompacted: false,
      hasCompleteAssistantBody: entry.assistantMessage?.finalized !== false,
      hydrateRef: entry.hydrateRef,
    };
  }
  if (entry.type === "thinking") {
    return {
      kind: "message",
      category: "thinking",
      id: aiActivityMessageTarget(entry)?.itemId ?? `thinking:${entry.ts}:${index}`,
      label: entry.complete ? "Thinking" : "Thinking · live",
      body: entry.delta,
      preview: previewText(entry.delta),
      ts: entry.ts,
      isCompacted: false,
      hydrateRef: entry.hydrateRef,
    };
  }
  if (
    entry.type === "compact" &&
    (entry.originalType === "text" || entry.originalType === "thinking")
  ) {
    const hydrated = entry.hydratedEntry;
    const hydratedBody =
      hydrated?.type === entry.originalType &&
      (hydrated.type === "text" || hydrated.type === "thinking")
        ? hydrated.delta
        : null;
    const category = entry.originalType === "text" ? "assistant" : "thinking";
    const body = hydratedBody ?? entry.detail ?? entry.title;
    return {
      kind: "message",
      category,
      id: aiActivityMessageTarget(entry)?.itemId ?? `${category}:compact:${entry.id}:${index}`,
      label: category === "assistant" ? "Assistant" : "Thinking",
      body,
      preview: previewText(body),
      ts: entry.ts,
      isCompacted: true,
      hasCompleteAssistantBody:
        hydratedBody !== null &&
        hydrated?.type === "text" &&
        hydrated.assistantMessage?.finalized !== false,
      compactId: entry.id,
      hydrateRef: entry.hydrateRef,
      originalType: entry.originalType,
    };
  }
  return null;
}

function ensureTool(map: Map<string, ToolAccumulator>, key: string): ToolAccumulator {
  const existing = map.get(key);
  if (existing) return existing;
  const created: ToolAccumulator = {
    id: key,
    name: "tool",
    ts: 0,
    input: {},
  };
  map.set(key, created);
  return created;
}

function retainRecordedDuration(tool: ToolAccumulator, entry: ToolResultEntry | CompactEntry) {
  const durationMs = normalizeToolDurationMs(entry.durationMs);
  if (durationMs === null) return;
  const basis = entry.durationBasis === "native-execution" ? "native-execution" : "observed";
  if (tool.recordedDuration?.basis === "native-execution" && basis !== "native-execution") return;
  tool.recordedDuration = { durationMs, basis };
}

function toolItemsFromLog(activityLog: PiRpcActivityEntry[]): AiActivityToolCallItem[] {
  const tools = new Map<string, ToolAccumulator>();

  for (const entry of activityLog) {
    if (entry.type === "tool-use") {
      const tool = ensureTool(tools, entry.id);
      tool.name = entry.name;
      tool.ts = entry.ts;
      tool.input = entry.input;
      tool.inputEntry = entry;
      continue;
    }

    if (entry.type === "tool-call-streaming") {
      const tool = ensureTool(tools, entry.id);
      tool.name = entry.name || tool.name;
      tool.ts = Math.max(tool.ts, entry.ts);
      tool.input = { partialArgs: entry.partialArgs };
      tool.streamingEntry = entry;
      continue;
    }

    if (entry.type === "tool-output-streaming") {
      const tool = ensureTool(tools, entry.toolUseId);
      tool.name = entry.toolName ?? tool.name;
      tool.ts = tool.ts || entry.ts;
      tool.outputStreamingEntry = entry;
      continue;
    }

    if (entry.type === "tool-result") {
      const tool = ensureTool(tools, entry.toolUseId);
      tool.name = entry.toolName ?? tool.name;
      tool.ts = tool.ts || entry.ts;
      tool.resultEntry = entry;
      retainRecordedDuration(tool, entry);
      continue;
    }

    if (entry.type === "compact" && entry.originalType === "tool-use") {
      const tool = ensureTool(tools, toolKeyFromCompact(entry));
      const hydrated = entry.hydratedEntry?.type === "tool-use" ? entry.hydratedEntry : null;
      tool.name = hydrated?.name ?? compactToolName(entry);
      tool.ts = entry.ts;
      tool.input = hydrated?.input ?? tool.input;
      tool.inputEntry = hydrated ?? tool.inputEntry;
      tool.inputCompactEntry = entry;
      continue;
    }

    if (entry.type === "compact" && entry.originalType === "tool-result") {
      const tool = ensureTool(tools, toolKeyFromCompact(entry));
      const hydrated = entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
      tool.name = hydrated?.toolName ?? compactToolName(entry);
      tool.ts = tool.ts || entry.ts;
      tool.resultEntry = hydrated ?? tool.resultEntry;
      tool.resultCompactEntry = entry;
      retainRecordedDuration(tool, entry);
      if (hydrated) retainRecordedDuration(tool, hydrated);
    }
  }

  return Array.from(tools.values())
    .map((tool): AiActivityToolCallItem => {
      const filePath =
        toolInputPath(tool.input) ??
        tool.resultEntry?.filePath ??
        tool.inputCompactEntry?.filePath ??
        tool.resultCompactEntry?.filePath ??
        null;
      const status =
        tool.resultEntry?.isError || tool.resultCompactEntry?.isError
          ? "error"
          : tool.resultEntry || tool.resultCompactEntry
            ? "done"
            : "running";
      const inputFallback = tool.inputCompactEntry?.detail ?? tool.streamingEntry?.partialArgs;
      const summary = filePath ?? toolInputSummary(tool.name, tool.input, inputFallback);
      return {
        kind: "tool",
        category: "tool",
        id: `tool:${tool.id}`,
        name: tool.name,
        label: `Tool Call · ${tool.name}`,
        summary,
        ts: tool.ts,
        status,
        filePath,
        input: tool.input,
        inputPreview: formatInputPreview(tool.name, tool.input, inputFallback),
        resultPreview: resultPreview(tool.resultEntry, tool.resultCompactEntry),
        recordedDuration: tool.recordedDuration,
        inputEntry: tool.inputEntry,
        resultEntry: tool.resultEntry,
        streamingEntry: tool.streamingEntry,
        outputStreamingEntry: tool.outputStreamingEntry,
        inputCompactEntry: tool.inputCompactEntry,
        resultCompactEntry: tool.resultCompactEntry,
      };
    })
    .sort((left, right) => right.ts - left.ts);
}

export function deriveAiActivityBrowser(activityLog: PiRpcActivityEntry[]): AiActivityBrowserModel {
  const messages = activityLog
    .map((entry, index) => messageFromEntry(entry, index))
    .filter((entry): entry is AiActivityMessageItem => Boolean(entry));
  const toolCalls = toolItemsFromLog(activityLog);
  const items: AiActivityBrowserItem[] = [...messages, ...toolCalls].sort(
    (left, right) => right.ts - left.ts,
  );

  const toolGroupCounts: Record<CockpitAiToolGroup, number> = { read: 0, write: 0, other: 0 };
  for (const call of toolCalls) toolGroupCounts[classifyCockpitAiToolName(call.name)] += 1;

  return {
    items,
    toolCalls,
    toolGroupCounts,
    counts: {
      assistant: messages.filter((item) => item.category === "assistant").length,
      thinking: messages.filter((item) => item.category === "thinking").length,
      tool: toolCalls.length,
      operator: messages.filter((item) => item.category === "operator").length,
    },
  };
}
