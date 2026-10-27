import type { KanbanMergeSession } from "../../../shared/kanban";

/** Only v2 handoff events interpret this field; legacy extensions stay opaque. */
export function parseMergeHandoffSession(value: unknown, path: string): KanbanMergeSession {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${path}: native handoff session must be an object.`);
  }
  const source = value as Record<string, unknown>;
  const keys = [
    "rpcSessionId",
    "runId",
    "sessionPath",
    "taskIdentity",
    "submissionId",
    "pendingRefusal",
  ] as const;
  if (
    keys.some(
      (key) =>
        typeof source[key] !== "string" ||
        !String(source[key]).trim() ||
        String(source[key]).length > 4096,
    ) ||
    !/^[a-f0-9]{64}$/.test(String(source.submissionId)) ||
    !/^\d+:\d+$/.test(String(source.taskIdentity)) ||
    !String(source.sessionPath).startsWith("/")
  ) {
    throw new Error(`${path}: invalid native handoff provenance.`);
  }
  return {
    ...source,
    rpcSessionId: String(source.rpcSessionId),
    runId: String(source.runId),
    sessionPath: String(source.sessionPath),
    taskIdentity: String(source.taskIdentity),
    submissionId: String(source.submissionId),
    pendingRefusal: String(source.pendingRefusal),
  };
}
