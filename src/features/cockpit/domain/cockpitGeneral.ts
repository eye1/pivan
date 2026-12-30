import type { PiRpcActivityEntry, ReadResultSizeMetadata } from "../../../shared/piActivity";
import {
  addReadSize,
  combineSizeSummaries,
  emptySizeSummary,
  fileReadIdentity,
  formatBytes,
  isContextLoadPath,
  recoverStreamingToolInput,
  type AiSessionContext,
  type ContextLoadSizeSummary,
  type ReadBasis,
} from "../../../shared/aiSessionContext";
import { isReadEquivalentTool } from "../../../shared/pi";
import { inferredReadsOf } from "../../../shared/inferredReads";
import { rawToolUseId, toolKeyFromCompact } from "../../../shared/piToolIdentity";
import {
  MIN_LARGEST_RESULT_BYTES,
  MIN_LONGEST_TOOL_CALL_DURATION_MS,
} from "./cockpitIndicatorCutoffs";

export function sortContextLoadsByReadSize(
  loads: Readonly<AiSessionContext["contextLoads"]>,
): AiSessionContext["contextLoads"] {
  return [...loads].sort((a, b) => {
    const aAvailable = a.size.availableReads > 0;
    const bAvailable = b.size.availableReads > 0;
    if (aAvailable !== bAvailable) return aAvailable ? -1 : 1;
    return aAvailable ? b.size.bytes - a.size.bytes : 0;
  });
}

import { MIN_LARGEST_FILE_READ_BYTES } from "./fileReadCutoff";

interface ToolResultPresentation {
  toolId: string;
  name: string;
  kind: string;
  inputSummary: string;
  filePath: string | null;
  isError: boolean;
  status: "done" | "error";
  preview: string;
  ts: number;
}

interface LargestToolResultRow extends ToolResultPresentation {
  id: string;
  bytes: number;
  sizeLabel: string;
}

export interface LargestToolResultsModel {
  rows: LargestToolResultRow[];
  completedResultCount: number;
  exactResultCount: number;
  unavailableResultCount: number;
  totalExactBytes: number;
  totalExactSizeLabel: string;
  belowThresholdExactResultCount: number;
}

interface LongestToolCallDurationRow extends ToolResultPresentation {
  id: string;
  durationMs: number;
  durationLabel: string;
  durationBasis: "native-execution" | "observed";
}

export interface LongestToolCallDurationsModel {
  rows: LongestToolCallDurationRow[];
  eligibleDurationCount: number;
  belowThresholdDurationCount: number;
}

export interface LargestFileReadRow {
  id: string;
  filePath: string;
  fileName: string;
  size: ContextLoadSizeSummary;
  readCount: number;
  ts: number;
}

export interface LargestFileReadsModel {
  rows: LargestFileReadRow[];
  completedReadCount: number;
  sizedFileCount: number;
  belowThresholdFileCount: number;
  total: ContextLoadSizeSummary;
}

interface ToolUseSnapshot {
  id: string;
  name: string;
  input: unknown;
  path: string | null;
  ts: number;
  startedAt?: number;
  inputSummary?: string;
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function validExactBytes(bytes?: number | null): number | null {
  return typeof bytes === "number" && Number.isFinite(bytes) && bytes >= 0 ? bytes : null;
}

function validDurationMs(durationMs?: number | null): number | null {
  return typeof durationMs === "number" &&
    Number.isFinite(durationMs) &&
    durationMs >= 0 &&
    durationMs <= Number.MAX_SAFE_INTEGER
    ? durationMs
    : null;
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  if (durationMs < 60_000) {
    const seconds = durationMs / 1000;
    return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  }
  const totalSeconds = Math.round(durationMs / 1000);
  const seconds = totalSeconds % 60;
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m ${String(seconds).padStart(2, "0")}s`;
  const minutes = totalMinutes % 60;
  const hours = Math.floor(totalMinutes / 60);
  return `${hours}h ${minutes}m`;
}

function exactBytesFromReadSize(readSize?: ReadResultSizeMetadata | null): number | null {
  if (!readSize) return null;
  return validExactBytes(readSize.bytes);
}

function exactBytesFromToolResult(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
): number | null {
  const retainedBytes = validExactBytes(entry.exactResultBytes);
  if (retainedBytes !== null) return retainedBytes;
  const readBytes = exactBytesFromReadSize(entry.readSize);
  if (readBytes !== null) return readBytes;
  if (entry.content.length > 0) return utf8ByteLength(entry.content);
  return null;
}

function exactBytesFromCompactResult(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): number | null {
  const retainedBytes = validExactBytes(entry.exactResultBytes);
  if (retainedBytes !== null) return retainedBytes;
  const readBytes = exactBytesFromReadSize(entry.readSize);
  if (readBytes !== null) return readBytes;
  const hydrated = entry.hydratedEntry;
  if (hydrated?.type === "tool-result") return exactBytesFromToolResult(hydrated);
  return null;
}

function exactBytesFromReadResult(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
): number | null {
  const readBytes = exactBytesFromReadSize(entry.readSize);
  if (readBytes !== null) return readBytes;
  return validExactBytes(entry.exactResultBytes);
}

function exactBytesFromCompactReadResult(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): number | null {
  const readBytes = exactBytesFromReadSize(entry.readSize);
  if (readBytes !== null) return readBytes;
  const retainedBytes = validExactBytes(entry.exactResultBytes);
  if (retainedBytes !== null) return retainedBytes;
  const hydrated = entry.hydratedEntry;
  if (hydrated?.type === "tool-result") return exactBytesFromReadResult(hydrated);
  return null;
}

function toolInputPath(input: unknown): string | null {
  const raw = input as Record<string, unknown> | undefined;
  const path = raw?.file_path ?? raw?.path;
  return typeof path === "string" && path ? path : null;
}

function toolInputSummary(name: string, input: unknown): string {
  if (typeof input === "string" && input.trim()) return truncatePreview(input, 120);
  const raw = input as Record<string, unknown> | undefined;
  const path = toolInputPath(input);
  if (path) return path;
  const command = raw?.command;
  if (typeof command === "string" && command) return command;
  const partialArgs = raw?.partialArgs;
  if (typeof partialArgs === "string" && partialArgs.trim()) {
    return truncatePreview(partialArgs, 120);
  }
  if (name === "bash") return "shell command";
  if (input === undefined) return "input unavailable";
  try {
    const json = JSON.stringify(input ?? {});
    return json.length > 120 ? `${json.slice(0, 120)}…` : json;
  } catch {
    return "tool input";
  }
}

function toolCategoryLabel(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  if (name.toLowerCase() === "bash") return "shell";
  if (typeof raw?.query === "string") return "search";
  if (typeof raw?.url === "string") return "network";
  if (toolInputPath(input)) return "file";
  return "tool";
}

function truncatePreview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}…`;
}

function compactToolName(entry: Extract<PiRpcActivityEntry, { type: "compact" }>): string {
  if (entry.toolName) return entry.toolName;
  if (entry.title.startsWith("Result: ")) return entry.title.slice("Result: ".length);
  if (entry.title.startsWith("Tool: ")) return entry.title.slice("Tool: ".length);
  return "tool";
}

function compactToolInputDetail(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): string | undefined {
  const detail = entry.detail?.trim();
  return detail ? detail : undefined;
}

function toolUseInputSummary(
  name: string,
  input: unknown,
  toolUse: ToolUseSnapshot | null,
): string {
  return toolUse?.inputSummary ?? toolInputSummary(name, input);
}

function resolveToolUse(
  toolUses: Map<string, ToolUseSnapshot>,
  streamingToolInputs: Map<string, ToolUseSnapshot>,
  toolUseId: string,
): ToolUseSnapshot | null {
  const toolUse = toolUses.get(toolUseId);
  if (toolUse?.input !== undefined) return toolUse;
  const streamingToolUse = streamingToolInputs.get(toolUseId);
  if (streamingToolUse?.input !== undefined) return streamingToolUse;
  return toolUse ?? streamingToolUse ?? null;
}

function recordCompactToolUse(
  toolUses: Map<string, ToolUseSnapshot>,
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): void {
  const id = rawToolUseId(entry);
  if (!id) return;
  const existing = toolUses.get(id);
  if (existing?.input !== undefined) return;
  const original =
    entry.hydratedEntry?.type === "tool-use" && entry.hydratedEntry.id === id
      ? entry.hydratedEntry
      : null;
  const input = original?.input ?? entry.readArguments;
  const detail = compactToolInputDetail(entry);
  toolUses.set(id, {
    id,
    name: compactToolName(entry),
    input,
    path: entry.filePath ?? toolInputPath(input),
    ts: entry.ts,
    ...(detail ? { inputSummary: truncatePreview(detail, 120) } : {}),
  });
}

interface CorrelatedToolResult {
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" | "compact" }>;
  toolUse: ToolUseSnapshot | null;
}

function* correlateToolResults(activityLog: PiRpcActivityEntry[]): Generator<CorrelatedToolResult> {
  const toolUses = new Map<string, ToolUseSnapshot>();
  const streamingToolInputs = new Map<string, ToolUseSnapshot>();

  for (const entry of activityLog) {
    if (entry.type === "tool-use") {
      toolUses.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input: entry.input,
        path: toolInputPath(entry.input),
        ts: entry.ts,
        startedAt: entry.startedAt,
      });
    } else if (entry.type === "compact" && entry.originalType === "tool-use") {
      recordCompactToolUse(toolUses, entry);
    } else if (entry.type === "tool-call-streaming") {
      const input = recoverStreamingToolInput(entry.partialArgs);
      streamingToolInputs.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input,
        path: toolInputPath(input),
        ts: entry.startedAt ?? entry.ts,
      });
    } else if (entry.type === "tool-result") {
      yield { entry, toolUse: resolveToolUse(toolUses, streamingToolInputs, entry.toolUseId) };
    } else if (entry.type === "compact" && entry.originalType === "tool-result") {
      const hydratedToolUseId =
        entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry.toolUseId : undefined;
      const toolUseId = entry.toolUseId ?? hydratedToolUseId;
      yield {
        entry,
        toolUse: toolUseId ? resolveToolUse(toolUses, streamingToolInputs, toolUseId) : null,
      };
    }
  }
}

function fileNameFromPath(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function resultPreview(
  entry:
    | Extract<PiRpcActivityEntry, { type: "tool-result" }>
    | Extract<PiRpcActivityEntry, { type: "compact" }>,
): string {
  if (entry.type === "tool-result") {
    const text = entry.content || entry.resultMeta || (entry.isError ? "failed" : "completed");
    return truncatePreview(text, 180);
  }
  const hydrated = entry.hydratedEntry;
  if (hydrated?.type === "tool-result") return resultPreview(hydrated);
  return truncatePreview(entry.detail ?? entry.resultMeta ?? entry.meta ?? "Compacted result", 180);
}

function isReadToolResult(toolName: string | undefined | null): boolean {
  return isReadEquivalentTool(toolName);
}

function toolResultPresentation(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" | "compact" }>,
  toolUse: ToolUseSnapshot | null,
  name: string,
): ToolResultPresentation {
  const compact = entry.type === "compact" ? entry : null;
  const result =
    entry.type === "tool-result"
      ? entry
      : entry.hydratedEntry?.type === "tool-result"
        ? entry.hydratedEntry
        : null;
  const input = toolUse?.input;
  const filePath =
    result?.filePath ?? compact?.filePath ?? toolUse?.path ?? toolInputPath(input) ?? null;
  const isError = result?.isError ?? Boolean(compact?.isError);
  return {
    toolId: entry.type === "compact" ? toolKeyFromCompact(entry) : entry.toolUseId,
    name,
    kind: toolCategoryLabel(name, input),
    inputSummary: (compact ? filePath : null) ?? toolUseInputSummary(name, input, toolUse),
    filePath,
    isError,
    status: isError ? "error" : "done",
    preview: resultPreview(entry),
    ts: entry.ts,
  };
}

function rowFromDurationResult(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
  toolUse: ToolUseSnapshot | null,
): LongestToolCallDurationRow | null {
  const retainedDurationMs = validDurationMs(entry.durationMs);
  const startTs = validDurationMs(toolUse?.startedAt ?? toolUse?.ts);
  const computedDurationMs =
    retainedDurationMs === null && startTs !== null && entry.ts >= startTs
      ? entry.ts - startTs
      : null;
  const durationMs = retainedDurationMs ?? validDurationMs(computedDurationMs);
  if (durationMs === null) return null;
  const name = entry.toolName ?? toolUse?.name ?? "tool";
  return {
    ...toolResultPresentation(entry, toolUse, name),
    id: `tool-duration:${entry.toolUseId}:${entry.ts}`,
    durationBasis:
      retainedDurationMs !== null && entry.durationBasis === "native-execution"
        ? "native-execution"
        : "observed",
    durationMs,
    durationLabel: formatDuration(durationMs),
  };
}

function rowFromCompactDurationResult(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
  toolUse: ToolUseSnapshot | null,
): LongestToolCallDurationRow | null {
  const hydrated = entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
  const preferred =
    hydrated &&
    validDurationMs(hydrated.durationMs) !== null &&
    (validDurationMs(entry.durationMs) === null ||
      (hydrated.durationBasis === "native-execution" && entry.durationBasis !== "native-execution"))
      ? hydrated
      : entry;
  const durationMs = validDurationMs(preferred.durationMs);
  if (durationMs === null) return null;
  const name = hydrated?.toolName ?? toolUse?.name ?? compactToolName(entry);
  return {
    ...toolResultPresentation(entry, toolUse, name),
    id: `compact-tool-duration:${entry.id}:${entry.ts}`,
    durationBasis: preferred.durationBasis === "native-execution" ? "native-execution" : "observed",
    durationMs,
    durationLabel: formatDuration(durationMs),
  };
}

export function deriveLongestLastingToolCalls(
  activityLog: PiRpcActivityEntry[],
  limit: number | null = 10,
): LongestToolCallDurationsModel {
  const rows: LongestToolCallDurationRow[] = [];

  for (const { entry, toolUse } of correlateToolResults(activityLog)) {
    if (entry.type === "tool-result") {
      const row = rowFromDurationResult(entry, toolUse);
      if (row) rows.push(row);
      continue;
    }

    if (entry.type === "compact") {
      const row = rowFromCompactDurationResult(entry, toolUse);
      if (row) rows.push(row);
    }
  }

  const unique = new Map<string, LongestToolCallDurationRow>();
  const unidentified: LongestToolCallDurationRow[] = [];
  for (const row of rows) {
    if (!row.toolId) {
      unidentified.push(row);
      continue;
    }
    const prior = unique.get(row.toolId);
    if (
      !prior ||
      (row.durationBasis === "native-execution" && prior.durationBasis !== "native-execution")
    )
      unique.set(row.toolId, row);
  }
  rows.splice(0, rows.length, ...unique.values(), ...unidentified);
  rows.sort(
    (left, right) =>
      right.durationMs - left.durationMs || right.ts - left.ts || left.id.localeCompare(right.id),
  );
  const thresholdQualifying = rows.filter(
    (row) => row.durationMs >= MIN_LONGEST_TOOL_CALL_DURATION_MS,
  );
  return {
    rows: limit === null ? thresholdQualifying : thresholdQualifying.slice(0, limit),
    eligibleDurationCount: rows.length,
    belowThresholdDurationCount: rows.length - thresholdQualifying.length,
  };
}

export function deriveLargestExactToolResults(
  activityLog: PiRpcActivityEntry[],
  displayedReadPaths: readonly string[],
  limit: number | null = 10,
): LargestToolResultsModel {
  const displayedReads = new Set(displayedReadPaths.map(fileReadIdentity));
  const rows: LargestToolResultRow[] = [];
  let completedResultCount = 0;
  let unavailableResultCount = 0;

  for (const { entry, toolUse } of correlateToolResults(activityLog)) {
    const compact = entry.type === "compact";
    const hydrated =
      compact && entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
    const name = compact
      ? (hydrated?.toolName ?? compactToolName(entry))
      : (entry.toolName ?? toolUse?.name ?? "tool");
    const selectionName = compact ? (hydrated?.toolName ?? toolUse?.name ?? name) : name;
    if (isReadToolResult(selectionName)) continue;
    const bytes = compact ? exactBytesFromCompactResult(entry) : exactBytesFromToolResult(entry);
    if (bytes !== null && selectionName.trim().toLowerCase() === "bash") {
      const fileBytes = inferredReadsOf(entry).reduce(
        (total, read) =>
          total + (displayedReads.has(fileReadIdentity(read.path)) ? (read.bytes ?? 0) : 0),
        0,
      );
      if (fileBytes > bytes / 2) continue;
    }
    completedResultCount += 1;
    if (bytes === null || isReadToolResult(name)) {
      unavailableResultCount += 1;
      continue;
    }
    rows.push({
      ...toolResultPresentation(entry, toolUse, name),
      id: compact
        ? `compact-tool-result:${entry.id}:${entry.ts}`
        : `tool-result:${entry.toolUseId}:${entry.ts}`,
      bytes,
      sizeLabel: formatBytes(bytes),
    });
  }

  rows.sort((left, right) => right.bytes - left.bytes || right.ts - left.ts);
  const thresholdQualifying = rows.filter((row) => row.bytes >= MIN_LARGEST_RESULT_BYTES);
  const exactResultCount = rows.length;
  const totalExactBytes = rows.reduce((total, row) => total + row.bytes, 0);
  return {
    rows: limit === null ? thresholdQualifying : thresholdQualifying.slice(0, limit),
    completedResultCount,
    exactResultCount,
    unavailableResultCount,
    totalExactBytes,
    totalExactSizeLabel: formatBytes(totalExactBytes),
    belowThresholdExactResultCount: rows.length - thresholdQualifying.length,
  };
}

function addAggregatedFileReadRow(
  rowsByPath: Map<string, LargestFileReadRow>,
  filePath: string,
  ts: number,
  bytes: number | null,
  basis: ReadBasis,
): void {
  const identity = fileReadIdentity(filePath);
  const row = rowsByPath.get(identity) ?? {
    id: `file-read:${identity}`,
    filePath,
    fileName: fileNameFromPath(filePath),
    size: emptySizeSummary(),
    readCount: 0,
    ts,
  };
  addReadSize(row.size, bytes === null ? null : { bytes }, basis);
  row.readCount += 1;
  row.ts = Math.max(row.ts, ts);
  rowsByPath.set(identity, row);
}

export function deriveLargestFileReads(
  activityLog: PiRpcActivityEntry[],
  limit: number | null = 10,
): LargestFileReadsModel {
  const rowsByPath = new Map<string, LargestFileReadRow>();
  const seenCalls = new Set<string>();
  const seenInferredCalls = new Set<string>();

  for (const { entry, toolUse } of correlateToolResults(activityLog)) {
    const rawId = rawToolUseId(entry, toolUse?.id);
    const inferredReads = inferredReadsOf(entry);
    const inferredKey = rawId ? `tool:${rawId}` : `ts:${entry.ts}`;
    if (inferredReads.length && !seenInferredCalls.has(inferredKey)) {
      seenInferredCalls.add(inferredKey);
      for (const read of inferredReads) {
        if (isContextLoadPath(read.path)) continue;
        addAggregatedFileReadRow(rowsByPath, read.path, entry.ts, read.bytes, "inferred");
      }
    }
    const key = rawId ? `${rawId}:${entry.ts}` : null;
    if (key && seenCalls.has(key)) continue;
    if (entry.type === "tool-result") {
      const name = entry.toolName ?? toolUse?.name ?? null;
      if (!isReadToolResult(name) || entry.isError) continue;
      const filePath = entry.filePath ?? toolUse?.path ?? toolInputPath(toolUse?.input) ?? null;
      if (!filePath || isContextLoadPath(filePath)) continue;
      if (key) seenCalls.add(key);
      addAggregatedFileReadRow(
        rowsByPath,
        filePath,
        entry.ts,
        exactBytesFromReadResult(entry),
        "exact",
      );
      continue;
    }

    if (entry.type === "compact") {
      const hydrated = entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
      const name = hydrated?.toolName ?? toolUse?.name ?? compactToolName(entry);
      if (!isReadToolResult(name) || (hydrated?.isError ?? Boolean(entry.isError))) continue;
      const filePath =
        hydrated?.filePath ??
        entry.filePath ??
        toolUse?.path ??
        toolInputPath(toolUse?.input) ??
        null;
      if (!filePath || isContextLoadPath(filePath)) continue;
      if (key) seenCalls.add(key);
      addAggregatedFileReadRow(
        rowsByPath,
        filePath,
        entry.ts,
        exactBytesFromCompactReadResult(entry),
        "exact",
      );
    }
  }

  const rows = Array.from(rowsByPath.values());
  const thresholdQualifying = rows
    .filter((row) => row.size.bytes >= MIN_LARGEST_FILE_READ_BYTES)
    .sort(
      (left, right) =>
        right.size.bytes - left.size.bytes ||
        right.ts - left.ts ||
        left.filePath.localeCompare(right.filePath),
    );
  const sizedFileCount = rows.filter((row) => row.size.availableReads > 0).length;
  const total = combineSizeSummaries(rows.map((row) => row.size));
  return {
    rows: limit === null ? thresholdQualifying : thresholdQualifying.slice(0, limit),
    completedReadCount: total.availableReads + total.unavailableReads,
    sizedFileCount,
    belowThresholdFileCount: sizedFileCount - thresholdQualifying.length,
    total,
  };
}
