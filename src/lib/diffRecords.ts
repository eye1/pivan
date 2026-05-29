import type { DiffRecord, DiffRecordSource, EditSource, PiRpcDiffPayload } from "../types";

function normalizeSlashes(path: string): string {
  return path.replace(/\\/g, "/");
}

function trimTrailingSlash(path: string): string {
  return path.replace(/\/+$/, "");
}

export function canonicalizeDiffPath(path: string, workspaceRoot?: string | null): string {
  const normalized = normalizeSlashes(path).trim();
  if (!normalized) return "unknown";
  if (!workspaceRoot || normalized.startsWith("/")) return normalized;
  return `${trimTrailingSlash(normalizeSlashes(workspaceRoot))}/${normalized.replace(/^\.\//, "")}`;
}

function normalizePathForId(path: string): string {
  return canonicalizeDiffPath(path).replace(/\s+/g, " ").trim() || "unknown";
}

export function buildPiRpcDiffRecordId({
  sessionId,
  toolCallId,
  path,
}: {
  sessionId: number;
  toolCallId?: string;
  path: string;
}): string {
  return `pi:${sessionId}:${toolCallId || "unknown-tool"}:${normalizePathForId(path)}`;
}

function diffRecordSourceFromPiPayload(
  diffPayload: PiRpcDiffPayload,
  toolName?: string,
): DiffRecordSource {
  if (diffPayload.source === "pi-rpc-tool-result-diff") return "pi-rpc-tool-result-diff";
  if (toolName === "write") return "pi-rpc-write-finalizer";
  return "pi-rpc-tool-result-diff";
}

export function editSourceFromDiffRecordSource(source: DiffRecordSource): EditSource {
  return source === "pi-rpc-tool-result-diff" ? "pi-rpc-tool-result-diff" : "pi-rpc";
}

export function diffRecordToPiRpcDiffPayload(record: DiffRecord): PiRpcDiffPayload {
  return {
    before: record.before,
    after: record.after,
    source: editSourceFromDiffRecordSource(record.source),
    ...(record.toolCallId ? { toolCallId: record.toolCallId } : {}),
    ...(record.toolName ? { toolName: record.toolName } : {}),
    ...(record.hunks ? { hunks: record.hunks } : {}),
  };
}

export function diffRecordFromPiRpcPayload({
  sessionId,
  rpcSessionId,
  turnId,
  path,
  workspaceRoot,
  now,
  diffPayload,
  toolCallId,
  toolName,
}: {
  sessionId: number;
  rpcSessionId?: string;
  turnId?: string;
  path: string;
  workspaceRoot?: string | null;
  now: number;
  diffPayload: PiRpcDiffPayload;
  toolCallId?: string;
  toolName?: string;
}): DiffRecord {
  const resolvedToolCallId = toolCallId ?? diffPayload.toolCallId;
  const resolvedToolName = toolName ?? diffPayload.toolName;
  const canonicalPath = canonicalizeDiffPath(path, workspaceRoot);
  return {
    id: buildPiRpcDiffRecordId({ sessionId, toolCallId: resolvedToolCallId, path: canonicalPath }),
    source: diffRecordSourceFromPiPayload(diffPayload, resolvedToolName),
    path: canonicalPath,
    createdTs: now,
    before: diffPayload.before,
    after: diffPayload.after,
    sessionId,
    ...(rpcSessionId ? { rpcSessionId } : {}),
    ...(turnId ? { turnId } : {}),
    ...(resolvedToolCallId ? { toolCallId: resolvedToolCallId } : {}),
    ...(resolvedToolName ? { toolName: resolvedToolName } : {}),
    ...(diffPayload.hunks ? { hunks: diffPayload.hunks } : {}),
    meta: {
      isNewFile: diffPayload.before.length === 0 && diffPayload.after.length > 0,
      isDeleted: diffPayload.before.length > 0 && diffPayload.after.length === 0,
    },
  };
}
