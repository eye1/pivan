import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { canonicalizeDiffPath } from "./diffRecords";

export type SessionReadFileStatus = "available" | "unavailable" | "unknown";

export interface SessionReadFileEntry {
  path: string;
  displayPath: string;
  fileName: string;
  readCount: number;
  errorCount: number;
  firstReadTs: number;
  lastReadTs: number;
  latestOrder: number;
  status: SessionReadFileStatus;
  latestMeta: string | null;
  latestRange: string | null;
}

export interface SessionActivityCounters {
  reads: number;
  writes: number;
  edits: number;
  bash: number;
  thinking: number;
  messages: number;
}

export interface SessionObservability {
  readFiles: SessionReadFileEntry[];
  counters: SessionActivityCounters;
}

interface ToolUseInfo {
  id: string;
  name: string;
  input: unknown;
  path: string | null;
  ts: number;
}

const ZERO_COUNTERS: SessionActivityCounters = {
  reads: 0,
  writes: 0,
  edits: 0,
  bash: 0,
  thinking: 0,
  messages: 0,
};

function pathFromInput(input: unknown): string | null {
  const raw = input as Record<string, unknown> | null | undefined;
  const path = raw?.path ?? raw?.file_path;
  return typeof path === "string" && path.trim() ? path : null;
}

function numberFromInput(input: unknown, key: string): number | null {
  const raw = input as Record<string, unknown> | null | undefined;
  const value = raw?.[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readRangeFromInput(input: unknown): string | null {
  const offset = numberFromInput(input, "offset");
  const limit = numberFromInput(input, "limit");
  if (offset === null && limit === null) return null;
  if (offset !== null && limit !== null) return `offset ${offset} · limit ${limit}`;
  if (offset !== null) return `offset ${offset}`;
  return `limit ${limit}`;
}

function normalizeToolName(name: string | undefined): string {
  return (name ?? "").trim().toLowerCase();
}

function displayPathFor(path: string, workspaceRoot?: string | null): string {
  const root = workspaceRoot?.replace(/\/+$/, "") ?? null;
  if (root && path.startsWith(`${root}/`)) return path.slice(root.length + 1);
  return path;
}

function fileNameFor(displayPath: string): string {
  return displayPath.split("/").filter(Boolean).pop() ?? displayPath;
}

function counterKeyForTool(name: string): keyof SessionActivityCounters | null {
  switch (normalizeToolName(name)) {
    case "read":
      return "reads";
    case "write":
      return "writes";
    case "edit":
      return "edits";
    case "bash":
      return "bash";
    default:
      return null;
  }
}

function compactToolName(entry: Extract<PiRpcActivityEntry, { type: "compact" }>): string | null {
  if (entry.toolName) return entry.toolName;
  if (entry.title.startsWith("Tool: ")) return entry.title.slice("Tool: ".length);
  if (entry.title.startsWith("Result: ")) return entry.title.slice("Result: ".length);
  return null;
}

function compactToolUseInfo(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): ToolUseInfo | null {
  if (entry.originalType !== "tool-use") return null;
  const name = compactToolName(entry);
  if (!name) return null;
  return {
    id: entry.toolUseId ?? entry.id.replace(/^tool-use:/, ""),
    name,
    input: null,
    path: entry.filePath ?? null,
    ts: entry.ts,
  };
}

function addReadFile(
  files: Map<string, SessionReadFileEntry>,
  params: {
    path: string;
    workspaceRoot?: string | null;
    ts: number;
    order: number;
    isError: boolean;
    meta: string | null;
    range: string | null;
  },
): void {
  const canonicalPath = canonicalizeDiffPath(params.path, params.workspaceRoot);
  const displayPath = displayPathFor(canonicalPath, params.workspaceRoot);
  const previous = files.get(canonicalPath);
  const next: SessionReadFileEntry = previous
    ? {
        ...previous,
        readCount: previous.readCount + 1,
        errorCount: previous.errorCount + (params.isError ? 1 : 0),
        lastReadTs: Math.max(previous.lastReadTs, params.ts),
        latestOrder: Math.max(previous.latestOrder, params.order),
        status: params.isError ? "unavailable" : "available",
        latestMeta: params.meta,
        latestRange: params.range,
      }
    : {
        path: canonicalPath,
        displayPath,
        fileName: fileNameFor(displayPath),
        readCount: 1,
        errorCount: params.isError ? 1 : 0,
        firstReadTs: params.ts,
        lastReadTs: params.ts,
        latestOrder: params.order,
        status: params.isError ? "unavailable" : "available",
        latestMeta: params.meta,
        latestRange: params.range,
      };
  files.set(canonicalPath, next);
}

export function deriveSessionObservability(
  activityLog: PiRpcActivityEntry[],
  workspaceRoot?: string | null,
): SessionObservability {
  const counters: SessionActivityCounters = { ...ZERO_COUNTERS };
  const readFiles = new Map<string, SessionReadFileEntry>();
  const toolUses = new Map<string, ToolUseInfo>();
  const countedToolIds = new Set<string>();
  let readOrder = 0;

  const countTool = (id: string, name: string) => {
    if (!id || countedToolIds.has(id)) return;
    const counterKey = counterKeyForTool(name);
    if (!counterKey) return;
    counters[counterKey] += 1;
    countedToolIds.add(id);
  };

  for (const entry of activityLog) {
    if (entry.type === "tool-use") {
      const info: ToolUseInfo = {
        id: entry.id,
        name: entry.name,
        input: entry.input,
        path: pathFromInput(entry.input),
        ts: entry.ts,
      };
      toolUses.set(entry.id, info);
      countTool(entry.id, entry.name);
      continue;
    }

    if (entry.type === "compact") {
      if (entry.originalType === "text" || entry.originalType === "user-input") {
        counters.messages += 1;
        continue;
      }
      if (entry.originalType === "thinking") {
        counters.thinking += 1;
        continue;
      }
      const compactUse = compactToolUseInfo(entry);
      if (compactUse) {
        toolUses.set(compactUse.id, compactUse);
        countTool(compactUse.id, compactUse.name);
        continue;
      }
      if (entry.originalType === "tool-result") {
        const name = compactToolName(entry) ?? "";
        const toolUseId = entry.toolUseId ?? entry.id;
        countTool(toolUseId, name);
        if (normalizeToolName(name) === "read" && entry.filePath) {
          readOrder += 1;
          addReadFile(readFiles, {
            path: entry.filePath,
            workspaceRoot,
            ts: entry.ts,
            order: readOrder,
            isError: Boolean(entry.isError),
            meta: entry.resultMeta ?? entry.meta ?? null,
            range: null,
          });
        }
      }
      continue;
    }

    if (entry.type === "tool-result") {
      const toolUse = toolUses.get(entry.toolUseId);
      const name = entry.toolName ?? toolUse?.name ?? "";
      countTool(entry.toolUseId, name);
      const filePath = entry.filePath ?? toolUse?.path ?? null;
      if (normalizeToolName(name) === "read" && filePath) {
        readOrder += 1;
        addReadFile(readFiles, {
          path: filePath,
          workspaceRoot,
          ts: entry.ts,
          order: readOrder,
          isError: entry.isError,
          meta: entry.resultMeta ?? null,
          range: readRangeFromInput(toolUse?.input),
        });
      }
      continue;
    }

    if (entry.type === "text" || entry.type === "user-input") {
      counters.messages += 1;
      continue;
    }

    if (entry.type === "thinking") {
      counters.thinking += 1;
    }
  }

  return {
    counters,
    readFiles: Array.from(readFiles.values()).sort((a, b) => {
      if (b.latestOrder !== a.latestOrder) return b.latestOrder - a.latestOrder;
      if (b.lastReadTs !== a.lastReadTs) return b.lastReadTs - a.lastReadTs;
      return a.displayPath.localeCompare(b.displayPath);
    }),
  };
}
