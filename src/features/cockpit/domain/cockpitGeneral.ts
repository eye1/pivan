import type { PiRpcActivityEntry, ReadResultSizeMetadata } from "../../../shared/piActivity";
import {
  isContextLoadPath,
  recoverStreamingToolInput,
  type AiSessionContext,
  type ReadBasis,
} from "../../../shared/aiSessionContext";
import { isReadEquivalentTool } from "../../../shared/pi";
import {
  toolCallEvidence,
  readContribution,
  inferredReadContribution,
  inferredReadsOf,
  type ToolCallEvidence,
  type ReadContribution,
} from "../../../shared/piToolEvidence";
import { toolKeyFromCompact } from "../../../shared/piToolIdentity";

export function sortContextLoadsByReadSize(
  loads: Readonly<AiSessionContext["contextLoads"]>,
): AiSessionContext["contextLoads"] {
  // Retain shared recency order for ties and wholly unavailable sizes.
  return [...loads].sort((a, b) => {
    const aAvailable = a.size.availableReads > 0;
    const bAvailable = b.size.availableReads > 0;
    if (aAvailable !== bAvailable) return aAvailable ? -1 : 1;
    return aAvailable ? b.size.bytes - a.size.bytes : 0;
  });
}

const MIN_LONGEST_TOOL_CALL_DURATION_MS = 5_000;
const MIN_LARGEST_RESULT_BYTES = 2 * 1024;
const MIN_LARGEST_FILE_READ_BYTES = 5 * 1024;

interface ToolResultPresentation {
  toolId: string;
  evidence: ToolCallEvidence;
  name: string;
  kind: string;
  input: unknown;
  inputSummary: string;
  inputDetail: string;
  filePath: string | null;
  isError: boolean;
  status: "done" | "error";
  preview: string;
  detail: string;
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
  /** Exact returned bytes, or a size estimated from a Bash command's file and range. */
  basis: ReadBasis;
  contributions: ReadContribution[];
  filePath: string;
  fileName: string;
  bytes: number;
  sizeLabel: string;
  readCount: number;
  ts: number;
}

export interface LargestFileReadsModel {
  /** Exact and inferred rows together, ranked by bytes. */
  rows: LargestFileReadRow[];
  completedReadCount: number;
  exactReadCount: number;
  unavailableReadCount: number;
  totalExactBytes: number;
  totalExactSizeLabel: string;
  belowThresholdExactReadCount: number;
  /** Estimated Bash reads: separate from every exact count and total above. */
  inferredReadCount: number;
  inferredFileCount: number;
  unavailableInferredReadCount: number;
  totalInferredBytes: number;
  totalInferredSizeLabel: string;
}

interface ToolUseSnapshot {
  hydrateRef?: import("../../../shared/piActivity").PiRpcActivityHydrateRef;
  id: string;
  name: string;
  input: unknown;
  path: string | null;
  ts: number;
  startedAt?: number;
  inputSummary?: string;
  inputDetail?: string;
}

const ROW_DETAIL_PREVIEW_CHARS = 2_000;

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kib = bytes / 1024;
  if (kib < 1024) return `${kib.toFixed(kib >= 10 ? 0 : 1)} KB`;
  const mib = kib / 1024;
  return `${mib.toFixed(mib >= 10 ? 0 : 1)} MB`;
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

function toolInputDetail(name: string, input: unknown): string {
  if (typeof input === "string" && input.trim()) return truncateDetail(input);
  const raw = input as Record<string, unknown> | undefined;
  const command = raw?.command;
  if (typeof command === "string" && command) return truncateDetail(command);
  const partialArgs = raw?.partialArgs;
  if (typeof partialArgs === "string" && partialArgs.trim()) return truncateDetail(partialArgs);
  if (name.toLowerCase() === "bash") return truncateDetail(toolInputSummary(name, input));
  if (input === undefined) return "Input unavailable for this compacted result.";
  try {
    return truncateDetail(JSON.stringify(input ?? {}, null, 2));
  } catch {
    return truncateDetail(String(input ?? ""));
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

function truncatePreview(text: string, maxChars = 560): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}…`;
}

function truncateDetail(text: string, maxChars = ROW_DETAIL_PREVIEW_CHARS): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}…\n\n[Detail preview truncated; exact byte totals remain available above.]`;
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

function toolUseInputDetail(name: string, input: unknown, toolUse: ToolUseSnapshot | null): string {
  return toolUse?.inputDetail ?? toolInputDetail(name, input);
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
  const evidence = toolCallEvidence(entry);
  const id = evidence.toolUseId;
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
    hydrateRef: evidence.inputRef ?? undefined,
    path: entry.filePath ?? toolInputPath(input),
    ts: entry.ts,
    ...(detail
      ? {
          inputSummary: truncatePreview(detail, 120),
          inputDetail: truncateDetail(detail),
        }
      : {}),
  });
}

interface CorrelatedToolResult {
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" | "compact" }>;
  toolUse: ToolUseSnapshot | null;
}

// Walk in supplied order: later inputs must never enrich an earlier result.
// Maps are call-local and results are yielded rather than retained a second time.
function* correlateToolResults(activityLog: PiRpcActivityEntry[]): Generator<CorrelatedToolResult> {
  const toolUses = new Map<string, ToolUseSnapshot>();
  const streamingToolInputs = new Map<string, ToolUseSnapshot>();

  for (const entry of activityLog) {
    if (entry.type === "tool-use") {
      toolUses.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input: entry.input,
        hydrateRef: entry.hydrateRef,
        path: toolInputPath(entry.input),
        ts: entry.ts,
        // Duration policy uses startedAt; size policies retain the event timestamp.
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
  maxChars = 180,
): string {
  if (entry.type === "tool-result") {
    const text = entry.content || entry.resultMeta || (entry.isError ? "failed" : "completed");
    return truncatePreview(text, maxChars);
  }
  const hydrated = entry.hydratedEntry;
  if (hydrated?.type === "tool-result") return resultPreview(hydrated, maxChars);
  return truncatePreview(
    entry.detail ?? entry.resultMeta ?? entry.meta ?? "Compacted result",
    maxChars,
  );
}

function resultDetail(
  entry:
    | Extract<PiRpcActivityEntry, { type: "tool-result" }>
    | Extract<PiRpcActivityEntry, { type: "compact" }>,
): string {
  if (entry.type === "tool-result") {
    const preview = resultPreview(entry, ROW_DETAIL_PREVIEW_CHARS);
    const parts = [
      entry.resultMeta,
      preview ? `Result preview:\n${preview}` : entry.isError ? "failed" : "completed",
      entry.content.length > ROW_DETAIL_PREVIEW_CHARS
        ? "Full result body omitted from the General summary to keep Cockpit memory bounded."
        : null,
    ].filter((part): part is string => typeof part === "string" && part.trim().length > 0);
    return parts.join("\n\n");
  }
  const hydrated = entry.hydratedEntry;
  if (hydrated?.type === "tool-result") return resultDetail(hydrated);
  const parts = [entry.resultMeta, entry.meta, entry.detail].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  return parts.length > 0
    ? truncateDetail(parts.join("\n\n"))
    : "Compacted result; exact content unavailable.";
}

function isReadToolResult(toolName: string | undefined | null): boolean {
  return isReadEquivalentTool(toolName);
}

// Metric owners resolve names and eligibility. Hydration supplies presentation,
// while compact identity and timestamp remain retained.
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
    evidence: toolCallEvidence(entry, toolUse),
    name,
    kind: toolCategoryLabel(name, input),
    input,
    inputSummary: (compact ? filePath : null) ?? toolUseInputSummary(name, input, toolUse),
    inputDetail: toolUseInputDetail(name, input, toolUse),
    filePath,
    isError,
    status: isError ? "error" : "done",
    preview: resultPreview(entry),
    detail: resultDetail(entry),
    ts: entry.ts,
  };
}

function rowFromToolResult(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
  toolUse: ToolUseSnapshot | null,
): LargestToolResultRow | null {
  const name = entry.toolName ?? toolUse?.name ?? "tool";
  if (isReadToolResult(name)) return null;
  const bytes = exactBytesFromToolResult(entry);
  if (bytes === null) return null;
  return {
    ...toolResultPresentation(entry, toolUse, name),
    id: `tool-result:${entry.toolUseId}:${entry.ts}`,
    bytes,
    sizeLabel: formatBytes(bytes),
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

function rowFromCompactResult(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
  toolUse: ToolUseSnapshot | null,
): LargestToolResultRow | null {
  const bytes = exactBytesFromCompactResult(entry);
  if (bytes === null) return null;
  const hydrated = entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry : null;
  const name = hydrated?.toolName ?? compactToolName(entry);
  if (isReadToolResult(name)) return null;
  return {
    ...toolResultPresentation(entry, toolUse, name),
    id: `compact-tool-result:${entry.id}:${entry.ts}`,
    bytes,
    sizeLabel: formatBytes(bytes),
  };
}

function rowFromFileReadResult(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
  filePath: string,
  toolUse: ToolUseSnapshot | null,
): LargestFileReadRow | null {
  const bytes = exactBytesFromReadResult(entry);
  if (bytes === null) return null;
  return {
    id: `file-read:${filePath}`,
    basis: "exact",
    contributions: [readContribution(entry, toolUse, filePath, bytes)],
    filePath,
    fileName: fileNameFromPath(filePath),
    bytes,
    sizeLabel: formatBytes(bytes),
    readCount: 1,
    ts: entry.ts,
  };
}

function rowFromCompactFileReadResult(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
  filePath: string,
  toolUse: ToolUseSnapshot | null,
): LargestFileReadRow | null {
  const bytes = exactBytesFromCompactReadResult(entry);
  if (bytes === null) return null;
  return {
    id: `file-read:${filePath}`,
    basis: "exact",
    contributions: [readContribution(entry, toolUse, filePath, bytes)],
    filePath,
    fileName: fileNameFromPath(filePath),
    bytes,
    sizeLabel: formatBytes(bytes),
    readCount: 1,
    ts: entry.ts,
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

  // A retained and hydrated/live representation of one tool is one timing contribution.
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
  limit: number | null = 10,
): LargestToolResultsModel {
  const rows: LargestToolResultRow[] = [];
  let completedResultCount = 0;
  let unavailableResultCount = 0;

  for (const { entry, toolUse } of correlateToolResults(activityLog)) {
    if (entry.type === "tool-result") {
      const row = rowFromToolResult(entry, toolUse);
      if (!row && isReadToolResult(entry.toolName ?? toolUse?.name)) continue;
      completedResultCount += 1;
      if (row) rows.push(row);
      else unavailableResultCount += 1;
      continue;
    }

    if (entry.type === "compact") {
      const compactName =
        entry.hydratedEntry?.type === "tool-result"
          ? (entry.hydratedEntry.toolName ?? toolUse?.name ?? compactToolName(entry))
          : (toolUse?.name ?? compactToolName(entry));
      if (isReadToolResult(compactName)) continue;
      completedResultCount += 1;
      const row = rowFromCompactResult(entry, toolUse);
      if (row) rows.push(row);
      else unavailableResultCount += 1;
    }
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

// Native read facts bind relative paths to their actual origin before this model.
// Only remove POSIX spelling aliases; never fold case, backslashes, symlinks or '..'.
function fileReadIdentity(path: string): string {
  if (!path.startsWith("/") || path.startsWith("//")) return path;
  return `/${path
    .split("/")
    .filter((part) => part && part !== ".")
    .join("/")}`;
}

function addAggregatedFileReadRow(
  rowsByPath: Map<string, LargestFileReadRow>,
  row: LargestFileReadRow,
): void {
  // The same file read exactly and inferred from Bash stays two distinct rows.
  const identity = `${row.basis === "exact" ? "" : `${row.basis}:`}${fileReadIdentity(row.filePath)}`;
  const previous = rowsByPath.get(identity);
  if (!previous) {
    // Identity is not the opener target: preserve the first actual path spelling.
    rowsByPath.set(identity, { ...row, id: `file-read:${identity}` });
    return;
  }

  const bytes = previous.bytes + row.bytes;
  rowsByPath.set(identity, {
    ...previous,
    bytes,
    sizeLabel: formatBytes(bytes),
    readCount: previous.readCount + row.readCount,
    contributions: [...previous.contributions, ...row.contributions],
    ts: Math.max(previous.ts, row.ts),
  });
}

/** Pass null to return every threshold-qualified file; numeric limits keep evidence bounded. */
export function deriveLargestExactFileReads(
  activityLog: PiRpcActivityEntry[],
  limit: number | null = 10,
): LargestFileReadsModel {
  const rowsByPath = new Map<string, LargestFileReadRow>();
  const inferredByPath = new Map<string, LargestFileReadRow>();
  let completedReadCount = 0;
  let unavailableReadCount = 0;
  let inferredReadCount = 0;
  let unavailableInferredReadCount = 0;
  const seenCalls = new Set<string>();
  const seenInferredCalls = new Set<string>();

  for (const { entry, toolUse } of correlateToolResults(activityLog)) {
    const rawId = toolCallEvidence(entry, toolUse).toolUseId;
    const inferredReads = inferredReadsOf(entry);
    // A live and a compacted/hydrated representation of one Bash call count once.
    const inferredKey = rawId ? `tool:${rawId}` : `ts:${entry.ts}`;
    if (inferredReads.length && !seenInferredCalls.has(inferredKey)) {
      seenInferredCalls.add(inferredKey);
      for (const read of inferredReads) {
        if (isContextLoadPath(read.path)) continue;
        inferredReadCount += 1;
        if (read.bytes === null) {
          unavailableInferredReadCount += 1;
          continue;
        }
        addAggregatedFileReadRow(inferredByPath, {
          id: `file-read:inferred:${read.path}`,
          basis: "inferred",
          contributions: [inferredReadContribution(entry, toolUse, read)],
          filePath: read.path,
          fileName: fileNameFromPath(read.path),
          bytes: read.bytes,
          sizeLabel: `≈ ${formatBytes(read.bytes)}`,
          readCount: 1,
          ts: entry.ts,
        });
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
      completedReadCount += 1;
      const row = rowFromFileReadResult(entry, filePath, toolUse);
      if (row) addAggregatedFileReadRow(rowsByPath, row);
      else unavailableReadCount += 1;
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
      completedReadCount += 1;
      const row = rowFromCompactFileReadResult(entry, filePath, toolUse);
      if (row) addAggregatedFileReadRow(rowsByPath, row);
      else unavailableReadCount += 1;
    }
  }

  const exactRows = Array.from(rowsByPath.values());
  const inferredRows = Array.from(inferredByPath.values()).map((row) => ({
    ...row,
    sizeLabel: `≈ ${formatBytes(row.bytes)}`,
  }));
  const rows = [...exactRows, ...inferredRows].sort(
    (left, right) =>
      right.bytes - left.bytes ||
      right.ts - left.ts ||
      left.filePath.localeCompare(right.filePath) ||
      left.basis.localeCompare(right.basis),
  );
  const thresholdQualifying = rows.filter((row) => row.bytes >= MIN_LARGEST_FILE_READ_BYTES);
  const exactQualifying = thresholdQualifying.filter((row) => row.basis === "exact").length;
  const totalExactBytes = exactRows.reduce((total, row) => total + row.bytes, 0);
  const totalInferredBytes = inferredRows.reduce((total, row) => total + row.bytes, 0);
  return {
    rows: limit === null ? thresholdQualifying : thresholdQualifying.slice(0, limit),
    completedReadCount,
    exactReadCount: exactRows.length,
    unavailableReadCount,
    totalExactBytes,
    totalExactSizeLabel: formatBytes(totalExactBytes),
    belowThresholdExactReadCount: exactRows.length - exactQualifying,
    inferredReadCount,
    inferredFileCount: inferredRows.length,
    unavailableInferredReadCount,
    totalInferredBytes,
    totalInferredSizeLabel: `≈ ${formatBytes(totalInferredBytes)}`,
  };
}
