import type { PiRpcActivityEntry, ReadResultSizeMetadata } from "../store/slices/piRpcSlice";
import { isReadEquivalentTool } from "./pi";

export interface LargestToolResultRow {
  id: string;
  name: string;
  kind: string;
  input: unknown;
  inputSummary: string;
  inputDetail: string;
  filePath: string | null;
  bytes: number;
  sizeLabel: string;
  isError: boolean;
  status: "done" | "error";
  preview: string;
  detail: string;
  ts: number;
}

export interface LargestToolResultsModel {
  rows: LargestToolResultRow[];
  completedResultCount: number;
  exactResultCount: number;
  unavailableResultCount: number;
  totalExactBytes: number;
  totalExactSizeLabel: string;
}

interface ToolUseSnapshot {
  id: string;
  name: string;
  input: unknown;
  path: string | null;
  ts: number;
}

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

function toolInputPath(input: unknown): string | null {
  const raw = input as Record<string, unknown> | undefined;
  const path = raw?.file_path ?? raw?.path;
  return typeof path === "string" && path ? path : null;
}

function toolInputSummary(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  const path = toolInputPath(input);
  if (path) return path;
  const command = raw?.command;
  if (typeof command === "string" && command) return command;
  if (name === "bash") return "shell command";
  if (input === undefined) return "input unavailable";
  try {
    const json = JSON.stringify(input ?? {});
    return json.length > 120 ? `${json.slice(0, 120)}…` : json;
  } catch {
    return "tool input";
  }
}

export function toolInputDetail(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  const command = raw?.command;
  if (typeof command === "string" && command) return command;
  if (name.toLowerCase() === "bash") return toolInputSummary(name, input);
  if (input === undefined) return "Input unavailable for this compacted result.";
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return String(input ?? "");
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

function compactToolName(entry: Extract<PiRpcActivityEntry, { type: "compact" }>): string {
  if (entry.toolName) return entry.toolName;
  if (entry.title.startsWith("Result: ")) return entry.title.slice("Result: ".length);
  if (entry.title.startsWith("Tool: ")) return entry.title.slice("Tool: ".length);
  return "tool";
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
    const parts = [entry.resultMeta, entry.content].filter(
      (part): part is string => typeof part === "string" && part.trim().length > 0,
    );
    return parts.length > 0 ? parts.join("\n\n") : entry.isError ? "failed" : "completed";
  }
  const hydrated = entry.hydratedEntry;
  if (hydrated?.type === "tool-result") return resultDetail(hydrated);
  const parts = [entry.resultMeta, entry.meta, entry.detail].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  return parts.length > 0 ? parts.join("\n\n") : "Compacted result; exact content unavailable.";
}

function isReadToolResult(toolName: string | undefined | null): boolean {
  return isReadEquivalentTool(toolName);
}

function rowFromToolResult(
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
  toolUse: ToolUseSnapshot | null,
): LargestToolResultRow | null {
  const name = entry.toolName ?? toolUse?.name ?? "tool";
  if (isReadToolResult(name)) return null;
  const bytes = exactBytesFromToolResult(entry);
  if (bytes === null) return null;
  const input = toolUse?.input;
  const filePath = entry.filePath ?? toolUse?.path ?? toolInputPath(input) ?? null;
  return {
    id: `tool-result:${entry.toolUseId}:${entry.ts}`,
    name,
    kind: toolCategoryLabel(name, input),
    input,
    inputSummary: toolInputSummary(name, input),
    inputDetail: toolInputDetail(name, input),
    filePath,
    bytes,
    sizeLabel: formatBytes(bytes),
    isError: entry.isError,
    status: entry.isError ? "error" : "done",
    preview: resultPreview(entry),
    detail: resultDetail(entry),
    ts: entry.ts,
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
  const input = toolUse?.input;
  const filePath =
    hydrated?.filePath ?? entry.filePath ?? toolUse?.path ?? toolInputPath(input) ?? null;
  const isError = hydrated?.isError ?? Boolean(entry.isError);
  return {
    id: `compact-tool-result:${entry.id}:${entry.ts}`,
    name,
    kind: toolCategoryLabel(name, input),
    input,
    inputSummary: filePath ?? toolInputSummary(name, input),
    inputDetail: toolInputDetail(name, input),
    filePath,
    bytes,
    sizeLabel: formatBytes(bytes),
    isError,
    status: isError ? "error" : "done",
    preview: resultPreview(entry),
    detail: resultDetail(entry),
    ts: entry.ts,
  };
}

export function deriveLargestExactToolResults(
  activityLog: PiRpcActivityEntry[],
  limit = 10,
): LargestToolResultsModel {
  const toolUses = new Map<string, ToolUseSnapshot>();
  const rows: LargestToolResultRow[] = [];
  let completedResultCount = 0;
  let unavailableResultCount = 0;

  for (const entry of activityLog) {
    if (entry.type === "tool-use") {
      toolUses.set(entry.id, {
        id: entry.id,
        name: entry.name,
        input: entry.input,
        path: toolInputPath(entry.input),
        ts: entry.ts,
      });
      continue;
    }

    if (entry.type === "compact" && entry.originalType === "tool-use" && entry.toolUseId) {
      toolUses.set(entry.toolUseId, {
        id: entry.toolUseId,
        name: compactToolName(entry),
        input: undefined,
        path: entry.filePath ?? null,
        ts: entry.ts,
      });
      continue;
    }

    if (entry.type === "tool-result") {
      const row = rowFromToolResult(entry, toolUses.get(entry.toolUseId) ?? null);
      if (!row && isReadToolResult(entry.toolName ?? toolUses.get(entry.toolUseId)?.name)) continue;
      completedResultCount += 1;
      if (row) rows.push(row);
      else unavailableResultCount += 1;
      continue;
    }

    if (entry.type === "compact" && entry.originalType === "tool-result") {
      const hydratedToolUseId =
        entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry.toolUseId : undefined;
      const toolUseId = entry.toolUseId ?? hydratedToolUseId;
      const toolUse = toolUseId ? (toolUses.get(toolUseId) ?? null) : null;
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
  const exactResultCount = rows.length;
  const totalExactBytes = rows.reduce((total, row) => total + row.bytes, 0);
  return {
    rows: rows.slice(0, limit),
    completedResultCount,
    exactResultCount,
    unavailableResultCount,
    totalExactBytes,
    totalExactSizeLabel: formatBytes(totalExactBytes),
  };
}
