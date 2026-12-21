import type { PiRpcActivityEntry, ReadResultSizeMetadata } from "./piActivity";
import { isReadEquivalentTool } from "./pi";
import {
  toolCallEvidence,
  readContribution,
  inferredReadContribution,
  inferredReadsOf,
  type ToolCallEvidence,
  type ReadContribution,
} from "./piToolEvidence";
import type { InferredRead } from "./inferredReads";

export type ReadBasis = "exact" | "inferred";
import { toolKeyFromCompact } from "./piToolIdentity";
import { classifyToolFailure, type WasteKind } from "./toolFailureClassification";

type AiSessionMessageKind = "assistant" | "thinking";

interface AiSessionMessage {
  id: string;
  kind: AiSessionMessageKind;
  label: string;
  body: string;
  preview: string;
  ts: number;
  isCompacted: boolean;
}

export interface WastedToolCallSummary extends FailedToolCallSummary {
  kind: WasteKind;
}

interface FailedToolCallSummary {
  id: string;
  toolId: string;
  evidence: ToolCallEvidence;
  name: string;
  summary: string;
  result: string;
  ts: number;
  input?: unknown;
  filePath?: string | null;
}

interface ContextLoadSizeSummary {
  availableReads: number;
  unavailableReads: number;
  lines: number;
  chars: number;
  bytes: number;
  label: string;
}

interface ContextLoadSummary {
  basis: ReadBasis;
  contributions: ReadContribution[];
  kind: "skill" | "command" | "pivan file";
  name: string;
  path: string;
  readCount: number;
  lastReadTs: number;
  size: ContextLoadSizeSummary;
}

interface MarkdownReadSummary {
  basis: ReadBasis;
  name: string;
  path: string;
  readCount: number;
  lastReadTs: number;
  size: ContextLoadSizeSummary;
}

export interface AiSessionContext {
  messages: AiSessionMessage[];
  latestAssistantMessage: AiSessionMessage | null;
  /** Flagged results whose error text shows sloppy tool use, newest first. */
  wastedToolCalls: WastedToolCallSummary[];
  wasteKindCounts: Partial<Record<WasteKind, number>>;
  /** Distinct completed tool calls: the denominator for the waste rate. */
  toolCallCount: number;
  /** Flagged results that are expected signals (failing tests, no-match searches). */
  expectedExitCount: number;
  contextLoads: ContextLoadSummary[];
  contextLoadTotalSize: ContextLoadSizeSummary;
  contextLoadInferredTotalSize: ContextLoadSizeSummary;
  markdownReads: MarkdownReadSummary[];
  markdownReadTotalSize: ContextLoadSizeSummary;
  markdownReadInferredTotalSize: ContextLoadSizeSummary;
}

interface ToolUseSnapshot {
  hydrateRef?: import("./piActivity").PiRpcActivityHydrateRef;
  id: string;
  name: string;
  input: unknown;
  path: string | null;
  ts: number;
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

export function recoverStreamingToolInput(partialArgs: string): unknown {
  const trimmed = partialArgs.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return { partialArgs: previewText(trimmed, 2_000) };
  }
}

function toolInputSummary(input: unknown): string {
  if (typeof input === "string" && input.trim()) return previewText(input, 160);
  const raw = input as Record<string, unknown> | null | undefined;
  const path = toolInputPath(input);
  if (path) return path;
  const command = raw?.command;
  if (typeof command === "string" && command.trim()) return command;
  const partialArgs = raw?.partialArgs;
  if (typeof partialArgs === "string" && partialArgs.trim()) return previewText(partialArgs, 160);
  if (input === undefined) return "input unavailable";
  try {
    const json = JSON.stringify(input ?? {});
    return previewText(json, 160);
  } catch {
    return "tool input";
  }
}

function compactToolName(entry: Extract<PiRpcActivityEntry, { type: "compact" }>): string {
  if (entry.toolName) return entry.toolName;
  if (entry.title.startsWith("Tool: ")) return entry.title.slice("Tool: ".length);
  if (entry.title.startsWith("Result: ")) return entry.title.slice("Result: ".length);
  return entry.title;
}

const PIVAN_TASK_CONTEXT_FILES = new Set([
  "checklist.md",
  "trace.md",
  "friction.md",
  "plan.md",
  "tech-spec.md",
  "kanban.json",
]);
const PIVAN_EPIC_CONTEXT_FILES = new Set(["epic.md", "index.md"]);

function isPivanEpicFolderName(part: string | undefined): boolean {
  return Boolean(part && /^e\d{4}-.+/i.test(part));
}

function isPivanTaskFolderName(part: string | undefined): boolean {
  return Boolean(part && /^t\d{3,}-.+/i.test(part));
}

function pivanContextLoadFromParts(
  path: string,
  parts: string[],
  lowerParts: string[],
  lastPart: string,
  lastPartLower: string,
): Pick<ContextLoadSummary, "kind" | "name" | "path"> | null {
  const epicsIndex = lowerParts.lastIndexOf("epics");
  if (epicsIndex === -1) return null;

  const epicPart = parts[epicsIndex + 1];
  if (!isPivanEpicFolderName(epicPart)) return null;

  const isEpicFile = parts.length === epicsIndex + 3 && PIVAN_EPIC_CONTEXT_FILES.has(lastPartLower);
  if (isEpicFile) return { kind: "pivan file", name: lastPart, path };

  const taskPart = parts[epicsIndex + 2];
  const isTaskFile =
    parts.length === epicsIndex + 4 &&
    isPivanTaskFolderName(taskPart) &&
    PIVAN_TASK_CONTEXT_FILES.has(lastPartLower);
  if (isTaskFile) return { kind: "pivan file", name: lastPart, path };

  return null;
}

function contextLoadFromPath(
  path: string | null | undefined,
): Pick<ContextLoadSummary, "kind" | "name" | "path"> | null {
  if (!path) return null;
  const parts = path.split(/[\\/]+/).filter(Boolean);
  const lowerParts = parts.map((part) => part.toLowerCase());
  const lastPart = parts[parts.length - 1] ?? "";
  const lastPartLower = lastPart.toLowerCase();

  if (lastPartLower === "agents.md") {
    return { kind: "skill", name: "AGENTS.md", path };
  }

  const pivanLoad = pivanContextLoadFromParts(path, parts, lowerParts, lastPart, lastPartLower);
  if (pivanLoad) return pivanLoad;

  const configRootIndex = Math.max(
    lowerParts.lastIndexOf(".agents"),
    lowerParts.lastIndexOf(".claude"),
    lowerParts.lastIndexOf(".pi"),
  );

  const skillIndex = lowerParts.lastIndexOf("skills");
  const isSkillDoc =
    configRootIndex !== -1 && skillIndex > configRootIndex && /\.md$/i.test(lastPart);
  if (isSkillDoc) {
    const skillName = parts[skillIndex + 1];
    if (skillName && skillName.toLowerCase() !== "skill.md") {
      const name = lastPartLower === "skill.md" ? skillName : parts.slice(skillIndex + 1).join("/");
      return { kind: "skill", name, path };
    }
  }

  const commandsIndex = lowerParts.lastIndexOf("commands");
  const isCommandDoc =
    configRootIndex !== -1 && commandsIndex > configRootIndex && /\.md$/i.test(lastPart);
  if (isCommandDoc) {
    const fileName = lastPart || "command";
    const name = fileName.replace(/\.md$/i, "");
    if (name) return { kind: "command", name, path };
  }

  return null;
}

export function isContextLoadPath(path: string | null | undefined): boolean {
  return contextLoadFromPath(path) !== null;
}

function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function markdownReadFromPath(
  path: string | null | undefined,
): Pick<MarkdownReadSummary, "name" | "path"> | null {
  if (!path || !/\.md$/i.test(path) || contextLoadFromPath(path)) return null;
  return { name: fileNameFromPath(path), path };
}

function readDedupKey(toolUseId: string | null | undefined, path: string): string {
  return toolUseId ? `tool:${toolUseId}` : `path:${path}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(kib >= 10 ? 0 : 1)} KB`;
  const mib = kib / 1024;
  return `${mib.toFixed(mib >= 10 ? 0 : 1)} MB`;
}

function formatSizeSummary(
  summary: Omit<ContextLoadSizeSummary, "label">,
  basis: ReadBasis = "exact",
): string {
  if (summary.availableReads === 0) return "size unavailable";
  const unavailableSuffix =
    summary.unavailableReads > 0 ? ` · ${summary.unavailableReads} size unavailable` : "";
  return `${basis === "inferred" ? "≈ " : ""}${formatBytes(summary.bytes)}${unavailableSuffix}`;
}

function combineSizeSummaries(
  summaries: ContextLoadSizeSummary[],
  basis: ReadBasis = "exact",
): ContextLoadSizeSummary {
  const combined = emptySizeSummary();
  for (const summary of summaries) {
    combined.availableReads += summary.availableReads;
    combined.unavailableReads += summary.unavailableReads;
    combined.lines += summary.lines;
    combined.chars += summary.chars;
    combined.bytes += summary.bytes;
  }
  combined.label = formatSizeSummary(combined, basis);
  return combined;
}

function emptySizeSummary(): ContextLoadSizeSummary {
  return {
    availableReads: 0,
    unavailableReads: 0,
    lines: 0,
    chars: 0,
    bytes: 0,
    label: "size unavailable",
  };
}

function measureReadSizeFromContent(content: string): ReadResultSizeMetadata | null {
  if (!content) return null;
  const lines = content.split("\n").length;
  const chars = content.length;
  const bytes = new TextEncoder().encode(content).length;
  return {
    lines,
    chars,
    bytes,
    label: `${lines} ${lines === 1 ? "line" : "lines"} · ${chars} ${chars === 1 ? "char" : "chars"}`,
  };
}

function parseReadSizeMeta(meta: string | undefined): ReadResultSizeMetadata | null {
  if (!meta) return null;
  const match = meta.match(/^(\d+) lines? · (\d+) chars?(?: · ([\d.]+) (B|KB|MB))?$/);
  if (!match) return null;
  const lines = Number(match[1]);
  const chars = Number(match[2]);
  if (!Number.isFinite(lines) || !Number.isFinite(chars)) return null;
  return {
    lines,
    chars,
    bytes: chars,
    label: `${lines} ${lines === 1 ? "line" : "lines"} · ${chars} ${chars === 1 ? "char" : "chars"}`,
  };
}

function addReadSize(
  size: ContextLoadSizeSummary,
  readSize: ReadResultSizeMetadata | null | undefined,
  basis: ReadBasis,
): void {
  if (readSize) {
    size.availableReads += 1;
    size.lines += readSize.lines;
    size.chars += readSize.chars;
    size.bytes += readSize.bytes;
  } else {
    size.unavailableReads += 1;
  }
  size.label = formatSizeSummary(size, basis);
}

function inferredReadSize(read: InferredRead): ReadResultSizeMetadata | null {
  if (read.bytes === null) return null;
  const lines = read.lines ?? 0;
  return { lines, chars: 0, bytes: read.bytes, label: `≈ ${formatBytes(read.bytes)}` };
}

function contextLoadSummaryKey(
  load: Pick<ContextLoadSummary, "kind" | "name" | "path">,
  basis: ReadBasis,
): string {
  const identity =
    load.kind === "command" ? `${load.kind}:${load.name}` : `${load.kind}:${load.path}`;
  return basis === "exact" ? identity : `${basis}:${identity}`;
}

function addContextLoad(
  loads: Map<string, ContextLoadSummary>,
  countedReads: Set<string>,
  path: string | null | undefined,
  ts: number,
  toolUseId?: string | null,
  readSize?: ReadResultSizeMetadata | null,
  contribution?: ReadContribution,
  basis: ReadBasis = "exact",
  dedupKeyOverride?: string,
): void {
  const load = contextLoadFromPath(path);
  if (!load) return;
  const dedupKey = dedupKeyOverride ?? readDedupKey(toolUseId, load.path);
  if (countedReads.has(dedupKey)) return;
  countedReads.add(dedupKey);

  const summaryKey = contextLoadSummaryKey(load, basis);
  const previous = loads.get(summaryKey);
  const size = { ...(previous?.size ?? emptySizeSummary()) };
  addReadSize(size, readSize, basis);

  loads.set(summaryKey, {
    ...load,
    basis,
    contributions: [...(previous?.contributions ?? []), ...(contribution ? [contribution] : [])],
    readCount: (previous?.readCount ?? 0) + 1,
    lastReadTs: Math.max(previous?.lastReadTs ?? 0, ts),
    size,
  });
}

function addMarkdownRead(
  reads: Map<string, MarkdownReadSummary>,
  countedReads: Set<string>,
  path: string | null | undefined,
  ts: number,
  toolUseId?: string | null,
  readSize?: ReadResultSizeMetadata | null,
  basis: ReadBasis = "exact",
  dedupKeyOverride?: string,
): void {
  const read = markdownReadFromPath(path);
  if (!read) return;
  const dedupKey = dedupKeyOverride ?? readDedupKey(toolUseId, read.path);
  if (countedReads.has(dedupKey)) return;
  countedReads.add(dedupKey);

  const key = basis === "exact" ? read.path : `${basis}:${read.path}`;
  const previous = reads.get(key);
  const size = { ...(previous?.size ?? emptySizeSummary()) };
  addReadSize(size, readSize, basis);

  reads.set(key, {
    ...read,
    basis,
    readCount: (previous?.readCount ?? 0) + 1,
    lastReadTs: Math.max(previous?.lastReadTs ?? 0, ts),
    size,
  });
}

function messageFromEntry(entry: PiRpcActivityEntry, index: number): AiSessionMessage | null {
  if (entry.type === "text") {
    return {
      id: `assistant:${entry.ts}:${index}`,
      kind: "assistant",
      label: "Assistant",
      body: entry.delta,
      preview: previewText(entry.delta),
      ts: entry.ts,
      isCompacted: false,
    };
  }
  if (entry.type === "thinking") {
    return {
      id: `thinking:${entry.ts}:${index}`,
      kind: "thinking",
      label: entry.complete ? "Thinking" : "Thinking · live",
      body: entry.delta,
      preview: previewText(entry.delta),
      ts: entry.ts,
      isCompacted: false,
    };
  }
  if (
    entry.type === "compact" &&
    (entry.originalType === "text" || entry.originalType === "thinking")
  ) {
    const kind: AiSessionMessageKind = entry.originalType === "text" ? "assistant" : "thinking";
    const body = entry.detail ?? entry.title;
    return {
      id: `${kind}:compact:${entry.id}:${index}`,
      kind,
      label: kind === "assistant" ? "Assistant" : "Thinking",
      body,
      preview: previewText(body),
      ts: entry.ts,
      isCompacted: true,
    };
  }
  return null;
}

function totalOf(
  rows: Array<{ basis: ReadBasis; size: ContextLoadSizeSummary }>,
  basis: ReadBasis,
): ContextLoadSizeSummary {
  return combineSizeSummaries(
    rows.filter((row) => row.basis === basis).map((row) => row.size),
    basis,
  );
}

export function deriveAiSessionContext(activityLog: PiRpcActivityEntry[]): AiSessionContext {
  const messages: AiSessionMessage[] = [];
  const wastedToolCalls: WastedToolCallSummary[] = [];
  const wasteKindCounts: Partial<Record<WasteKind, number>> = {};
  const completedToolCalls = new Set<string>();
  let expectedExitCount = 0;

  /** Count one completed tool call once and classify it when flagged as an error. */
  function recordToolResult(
    id: string,
    isError: boolean,
    name: string,
    fullText: string,
    row: FailedToolCallSummary,
  ) {
    if (completedToolCalls.has(id)) return;
    completedToolCalls.add(id);
    if (!isError) return;
    const kind = classifyToolFailure(name, fullText);
    if (kind === "aborted") return;
    if (kind === "expected") {
      expectedExitCount += 1;
      return;
    }
    wasteKindCounts[kind] = (wasteKindCounts[kind] ?? 0) + 1;
    wastedToolCalls.push({ ...row, kind });
  }
  const toolUses = new Map<string, ToolUseSnapshot>();
  const streamingToolInputs = new Map<string, ToolUseSnapshot>();
  const readToolUses: ToolUseSnapshot[] = [];
  const readResultsSeen = new Set<string>();
  const contextLoads = new Map<string, ContextLoadSummary>();
  const countedContextReads = new Set<string>();
  const markdownReads = new Map<string, MarkdownReadSummary>();
  const countedMarkdownReads = new Set<string>();

  function recordInferredReads(entry: PiRpcActivityEntry, toolUse: ToolUseSnapshot | null) {
    const reads = inferredReadsOf(entry);
    if (!reads.length) return;
    const rawId = toolCallEvidence(entry, toolUse).toolUseId;
    reads.forEach((read, index) => {
      const dedupKey = `inferred:${rawId ? `tool:${rawId}` : `ts:${entry.ts}`}:${index}`;
      const size = inferredReadSize(read);
      addContextLoad(
        contextLoads,
        countedContextReads,
        read.path,
        entry.ts,
        rawId,
        size,
        inferredReadContribution(entry, toolUse, read),
        "inferred",
        dedupKey,
      );
      addMarkdownRead(
        markdownReads,
        countedMarkdownReads,
        read.path,
        entry.ts,
        rawId,
        size,
        "inferred",
        dedupKey,
      );
    });
  }

  function recordCompactResult(entry: Extract<PiRpcActivityEntry, { type: "compact" }>) {
    const original = entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
    const rawId = toolCallEvidence(entry).toolUseId;
    const toolUse = rawId ? (toolUses.get(rawId) ?? streamingToolInputs.get(rawId)) : undefined;
    const name = original?.toolName ?? entry.toolName ?? toolUse?.name ?? compactToolName(entry);
    const path = original?.filePath ?? entry.filePath ?? toolUse?.path;
    const readSize =
      entry.readSize ?? original?.readSize ?? parseReadSizeMeta(entry.resultMeta ?? entry.meta);
    if (isReadEquivalentTool(name) && rawId) readResultsSeen.add(rawId);
    if (isReadEquivalentTool(name) && !(original?.isError ?? entry.isError)) {
      addContextLoad(
        contextLoads,
        countedContextReads,
        path,
        entry.ts,
        rawId ?? entry.id,
        readSize,
        readContribution(entry, toolUse ?? null, path ?? null, readSize?.bytes ?? null),
      );
      addMarkdownRead(
        markdownReads,
        countedMarkdownReads,
        entry.filePath,
        entry.ts,
        entry.toolUseId ?? entry.id,
        readSize,
      );
    }
    recordInferredReads(entry, toolUse ?? null);
    const input = toolUse?.input;
    const resultText =
      original?.content ?? entry.resultMeta ?? entry.meta ?? entry.detail ?? "error";
    recordToolResult(
      entry.toolUseId ?? entry.id,
      Boolean(original?.isError ?? entry.isError),
      name,
      resultText,
      {
        id: entry.toolUseId ?? entry.id,
        toolId: toolKeyFromCompact(entry),
        evidence: toolCallEvidence(entry, toolUse),
        name,
        summary:
          entry.filePath ??
          (input !== undefined ? toolInputSummary(input) : (entry.detail ?? "tool result")),
        result: previewText(entry.resultMeta ?? entry.meta ?? entry.detail ?? "error", 240),
        ts: entry.ts,
        input,
        filePath: path ?? null,
      },
    );
  }

  activityLog.forEach((entry, index) => {
    const message = messageFromEntry(entry, index);
    if (message) messages.push(message);

    if (entry.type === "tool-use") {
      const path = toolInputPath(entry.input);
      toolUses.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input: entry.input,
        hydrateRef: entry.hydrateRef,
        path,
        ts: entry.ts,
      });
      if (isReadEquivalentTool(entry.name)) readToolUses.push(toolUses.get(entry.id)!);
      return;
    }

    if (entry.type === "compact" && entry.originalType === "tool-use") {
      const evidence = toolCallEvidence(entry);
      const id = evidence.toolUseId;
      if (!id) return;
      const original =
        entry.hydratedEntry?.type === "tool-use" && entry.hydratedEntry.id === id
          ? entry.hydratedEntry
          : null;
      const input = original?.input ?? entry.readArguments;
      const snapshot = {
        id,
        name: original?.name ?? compactToolName(entry),
        input,
        path: entry.filePath ?? toolInputPath(input),
        ts: entry.ts,
        hydrateRef: evidence.inputRef ?? undefined,
      };
      toolUses.set(id, snapshot);
      if (isReadEquivalentTool(snapshot.name)) readToolUses.push(snapshot);
      return;
    }

    if (entry.type === "tool-call-streaming") {
      const input = recoverStreamingToolInput(entry.partialArgs);
      streamingToolInputs.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input,
        path: toolInputPath(input),
        ts: entry.startedAt ?? entry.ts,
      });
      return;
    }

    if (entry.type === "tool-result") {
      const toolUse = toolUses.get(entry.toolUseId);
      const streamingToolInput = streamingToolInputs.get(entry.toolUseId);
      const input = toolUse?.input ?? streamingToolInput?.input;
      const name = entry.toolName ?? toolUse?.name ?? streamingToolInput?.name ?? "tool";
      const path = entry.filePath ?? toolUse?.path ?? streamingToolInput?.path ?? null;
      if (isReadEquivalentTool(name)) {
        readResultsSeen.add(entry.toolUseId);
        if (!entry.isError) {
          const readSize =
            entry.readSize ??
            parseReadSizeMeta(entry.resultMeta) ??
            measureReadSizeFromContent(entry.content);
          addContextLoad(
            contextLoads,
            countedContextReads,
            path,
            entry.ts,
            entry.toolUseId,
            readSize,
            readContribution(
              entry,
              toolUse ?? streamingToolInput ?? null,
              path,
              readSize?.bytes ?? null,
            ),
          );
          addMarkdownRead(
            markdownReads,
            countedMarkdownReads,
            path,
            entry.ts,
            entry.toolUseId,
            readSize,
          );
        }
      }
      recordInferredReads(entry, toolUse ?? streamingToolInput ?? null);
      recordToolResult(
        entry.toolUseId,
        Boolean(entry.isError),
        name,
        `${entry.resultMeta ?? ""}\n${entry.content ?? ""}`,
        {
          id: entry.toolUseId,
          toolId: entry.toolUseId,
          evidence: toolCallEvidence(entry, toolUse ?? streamingToolInput),
          name,
          summary: path ?? toolInputSummary(input),
          result: previewText(entry.resultMeta ?? entry.content ?? "error", 240),
          ts: entry.ts,
          input,
          filePath: path,
        },
      );
      return;
    }

    if (entry.type === "compact" && entry.originalType === "tool-result")
      recordCompactResult(entry);
  });

  for (const readUse of readToolUses) {
    if (readResultsSeen.has(readUse.id)) continue;
    addContextLoad(contextLoads, countedContextReads, readUse.path, readUse.ts, readUse.id, null, {
      ...readContribution({ type: "tool-use", ...readUse }, readUse, readUse.path, null, true),
    });
  }

  const sortedMessages = messages.sort((left, right) => right.ts - left.ts);
  const latestAssistantMessage =
    sortedMessages.find((message) => message.kind === "assistant") ?? sortedMessages[0] ?? null;

  const sortedContextLoads = Array.from(contextLoads.values()).sort(
    (left, right) => right.lastReadTs - left.lastReadTs,
  );
  const sortedMarkdownReads = Array.from(markdownReads.values()).sort(
    (left, right) => right.lastReadTs - left.lastReadTs,
  );

  return {
    messages: sortedMessages,
    latestAssistantMessage,
    wastedToolCalls: wastedToolCalls.sort((left, right) => right.ts - left.ts),
    wasteKindCounts,
    toolCallCount: completedToolCalls.size,
    expectedExitCount,
    contextLoads: sortedContextLoads,
    contextLoadTotalSize: totalOf(sortedContextLoads, "exact"),
    contextLoadInferredTotalSize: totalOf(sortedContextLoads, "inferred"),
    markdownReads: sortedMarkdownReads,
    markdownReadTotalSize: totalOf(sortedMarkdownReads, "exact"),
    markdownReadInferredTotalSize: totalOf(sortedMarkdownReads, "inferred"),
  };
}
