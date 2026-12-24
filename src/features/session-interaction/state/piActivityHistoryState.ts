import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { PayloadAction } from "@reduxjs/toolkit";
import { isIdentifiableActivityMessage } from "../../../shared/aiActivityMessageIdentity";
import type {
  PiBriefAccess,
  PiRpcActivityEntry,
  PiSessionActivityRange,
} from "../../../shared/piActivity";
import { normalizeToolDurationMs } from "../../../shared/piRpcActivityLog";
import { compactSessionActivity } from "../domain/openQuestionnaire";
import { acceptActivityHistory } from "./piSessionActivityRangeState";
import { replaceSessionPath } from "./piSessionInitialization";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

export function identifyMessage(
  session: PiRpcSessionState,
  entry: PiRpcActivityEntry,
): PiRpcActivityEntry {
  if (!isIdentifiableActivityMessage(entry)) return entry;
  if ((entry.type === "user-input" || entry.type === "initial-prompt") && !entry.operatorKey)
    entry = { ...entry, operatorKey: bytesToHex(sha256(new TextEncoder().encode(entry.text))) };
  if (entry.traceId) return entry;
  const sequence = session.nextTraceId ?? 0;
  session.nextTraceId = sequence + 1;
  return { ...entry, traceId: `entry-${sequence}` };
}

export function loadActivityHistory(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    entries: PiRpcActivityEntry[];
    sessionPath?: string | null;
    activityRange?: PiSessionActivityRange | null;
    briefAccesses?: PiBriefAccess[];
    requestId?: string;
  }>,
) {
  const { sessionId, entries, sessionPath, briefAccesses } = action.payload;
  const session = state.sessions[sessionId];
  if (!session || !acceptActivityHistory(session, action.payload)) return;
  session.activityGeneration = (session.activityGeneration ?? 0) + 1;
  const retainedNative = new Map<string, number>();
  if (!sessionPath || !session.activeSessionPath || sessionPath === session.activeSessionPath) {
    for (const prior of session.activityLog) {
      if (
        (prior.type === "tool-result" ||
          (prior.type === "compact" && prior.originalType === "tool-result")) &&
        prior.toolUseId &&
        prior.durationBasis === "native-execution"
      ) {
        const duration = normalizeToolDurationMs(prior.durationMs);
        if (duration !== null) retainedNative.set(prior.toolUseId, duration);
      }
    }
  }
  session.activityLog = compactSessionActivity(
    entries.map((entry) => {
      if (
        (entry.type === "tool-result" ||
          (entry.type === "compact" && entry.originalType === "tool-result")) &&
        entry.toolUseId &&
        (entry.durationBasis !== "native-execution" ||
          normalizeToolDurationMs(entry.durationMs) === null)
      ) {
        const durationMs = retainedNative.get(entry.toolUseId);
        if (durationMs !== undefined)
          return { ...entry, durationMs, durationBasis: "native-execution" as const };
      }
      if (isIdentifiableActivityMessage(entry)) {
        return identifyMessage(session, {
          ...entry,
          traceId: undefined,
          ...(entry.type === "text" || entry.type === "thinking"
            ? { assistantMessage: { finalized: true } }
            : {}),
        });
      }
      return entry;
    }),
  );
  session.error = null;
  if (sessionPath) replaceSessionPath(session, sessionPath, true);
  session.briefAccesses = briefAccesses;
}
