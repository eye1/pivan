import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import type { InferredRead } from "../../../shared/inferredReads";
import type { PiRpcDiffPayload } from "../../../types/piRpcDiff";
import {
  measureExactResultBytes,
  measureReadResultSize,
  normalizeToolDurationMs,
  toolInputPath,
} from "../../../shared/piRpcActivityLog";
import type { PiRpcSessionState } from "./piRpcSlice";
import { completeToolExecution } from "./piToolExecutionState";
import { observeTiming } from "./piSessionTimingState";

export type CompletedToolResult = {
  sessionId: string;
  toolUseId: string;
  content: string;
  isError: boolean;
  durationMs?: number;
  toolName?: string;
  filePath?: string;
  diffRecordId?: string;
  diffPayload?: PiRpcDiffPayload;
  origin?: ToolLogOrigin;
  inferredReads?: InferredRead[];
};

/** One completed-result projection in the existing session owner, including compact duplicates. */
export function receiveToolResult(
  session: PiRpcSessionState,
  result: CompletedToolResult,
  append: (session: PiRpcSessionState, entry: PiRpcActivityEntry) => void,
  completionTs: number,
): void {
  const { toolUseId, content, isError, toolName, filePath, diffRecordId, diffPayload, origin } =
    result;
  const nativeDuration = normalizeToolDurationMs(result.durationMs);
  const previous = session.activityLog.find(
    (entry) =>
      (entry.type === "tool-result" ||
        (entry.type === "compact" && entry.originalType === "tool-result")) &&
      Boolean(toolUseId) &&
      entry.toolUseId === toolUseId,
  );
  if (previous && (previous.type === "tool-result" || previous.type === "compact")) {
    if (
      nativeDuration !== null &&
      (previous.durationBasis !== "native-execution" ||
        normalizeToolDurationMs(previous.durationMs) === null)
    ) {
      previous.durationMs = nativeDuration;
      previous.durationBasis = "native-execution";
    }
    return;
  }
  const wasExecuting = Boolean(session.liveResponse?.executions?.[toolUseId]);
  completeToolExecution(session, toolUseId);
  if (wasExecuting) observeTiming(session, "wait");
  for (let i = session.activityLog.length - 1; i >= 0; i--) {
    const entry = session.activityLog[i];
    if (entry.type === "tool-output-streaming" && entry.toolUseId === toolUseId)
      session.activityLog.splice(i, 1);
  }
  const matchingToolUse = [...session.activityLog]
    .reverse()
    .find(
      (entry): entry is Extract<PiRpcActivityEntry, { type: "tool-use" }> =>
        entry.type === "tool-use" && entry.id === toolUseId,
    );
  if (matchingToolUse && origin) matchingToolUse.origin = origin;
  const resolvedToolName = toolName ?? matchingToolUse?.name;
  const resolvedFilePath = filePath ?? toolInputPath(matchingToolUse?.input);
  const omitReadContent = resolvedToolName === "read" && Boolean(resolvedFilePath) && !isError;
  const readSize = omitReadContent ? measureReadResultSize(content) : null;
  const exactResultBytes =
    resolvedToolName?.toLowerCase() === "read" ? null : measureExactResultBytes(content);
  const startedAt = matchingToolUse?.startedAt ?? matchingToolUse?.ts;
  const observedDuration =
    typeof startedAt === "number" && Number.isFinite(startedAt) && completionTs >= startedAt
      ? normalizeToolDurationMs(completionTs - startedAt)
      : null;
  const durationMs = nativeDuration ?? observedDuration;
  append(session, {
    type: "tool-result",
    ...((origin ?? matchingToolUse?.origin) ? { origin: origin ?? matchingToolUse?.origin } : {}),
    toolUseId,
    content: omitReadContent ? "" : content,
    isError,
    ts: completionTs,
    ...(resolvedToolName ? { toolName: resolvedToolName } : {}),
    ...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
    ...(diffRecordId ? { diffRecordId } : {}),
    ...(diffPayload && !diffRecordId ? { diffPayload } : {}),
    ...(exactResultBytes !== null ? { exactResultBytes } : {}),
    ...(readSize ? { resultMeta: readSize.label, readSize } : {}),
    ...(result.inferredReads?.length && !isError ? { inferredReads: result.inferredReads } : {}),
    ...(durationMs !== null
      ? { durationMs, durationBasis: nativeDuration !== null ? "native-execution" : "observed" }
      : {}),
  });
}
