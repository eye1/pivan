import type { DiffRecord, DiffRecordSource, EditSource, PiRpcDiffPayload } from "./cockpitFacts";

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

function stableStringHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function diffPayloadIdentity(diffPayload: PiRpcDiffPayload): string {
  return stableStringHash(
    JSON.stringify({
      before: diffPayload.before,
      after: diffPayload.after,
      source: diffPayload.source,
      toolCallId: diffPayload.toolCallId,
      toolName: diffPayload.toolName,
      hunks: diffPayload.hunks ?? null,
    }),
  );
}

export function buildPiRpcDiffRecordId({
  sessionId,
  toolCallId,
  path,
  payloadIdentity,
}: {
  sessionId: number;
  toolCallId?: string;
  path: string;
  payloadIdentity?: string;
}): string {
  const suffix = payloadIdentity ? `:${payloadIdentity}` : "";
  return `pi:${sessionId}:${toolCallId || "unknown-tool"}:${normalizePathForId(path)}${suffix}`;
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
    id: buildPiRpcDiffRecordId({
      sessionId,
      toolCallId: resolvedToolCallId,
      path: canonicalPath,
      payloadIdentity: diffPayloadIdentity(diffPayload),
    }),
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
