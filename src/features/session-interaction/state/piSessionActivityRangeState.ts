import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiSessionActivityRange } from "../../../shared/piActivity";
import { validActivityRange } from "../../../shared/piSessionStatus";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

export interface PiActivityRangeState {
  /** Undefined is a fresh live identity; null is unavailable historical coverage. */
  activityRange?: PiSessionActivityRange | null;
  activityIdentityGeneration?: number;
  activityRuntimeSessionId?: string;
  activityBoundarySequence?: number;
  activityLiveEnd?: number;
  activityHistoryRequest?: {
    requestId: string;
    sessionPath: string;
    stopMessageId: string | null;
    connectionGeneration: number | undefined;
    identityGeneration: number;
    boundarySequence: number;
  };
}

/** Identity changes, not presentation clearing, discard the logical activity span. */
export function resetActivityIdentity(session: PiRpcSessionState) {
  session.activityIdentityGeneration = (session.activityIdentityGeneration ?? 0) + 1;
  session.activityRange = undefined;
  session.activityLiveEnd = undefined;
  session.activityBoundarySequence = 0;
  session.activityHistoryRequest = undefined;
}

/** Only accepted activity boundaries call this; metadata and render ticks never do. */
export function observeActivityBoundary(session: PiRpcSessionState, ts: number) {
  if (!Number.isSafeInteger(ts) || ts < 0) return;
  session.activityBoundarySequence = (session.activityBoundarySequence ?? 0) + 1;
  session.activityLiveEnd = ts;
  if (session.activityRange === null) return;
  if (!session.activityRange) {
    session.activityRange = {
      sessionId: null,
      stopMessageId: null,
      complete: true,
      startMs: ts,
      endMs: ts,
      activityCount: 1,
    };
    return;
  }
  const range = session.activityRange;
  if (range.stopMessageId !== null) return;
  if (range.endMs !== null && ts < range.endMs) range.complete = false;
  range.endMs = ts;
  range.activityCount += 1;
}

export function requestActivityHistory(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    requestId: string;
    sessionPath: string;
    stopMessageId?: string;
  }>,
) {
  const session = state.sessions[action.payload.sessionId];
  if (
    !session ||
    (session.activeSessionPath && session.activeSessionPath !== action.payload.sessionPath)
  )
    return;
  session.activityHistoryRequest = {
    requestId: action.payload.requestId,
    sessionPath: action.payload.sessionPath,
    stopMessageId: action.payload.stopMessageId ?? null,
    connectionGeneration: session.connectionGeneration,
    identityGeneration: session.activityIdentityGeneration ?? 0,
    boundarySequence: session.activityBoundarySequence ?? 0,
  };
}

export function isActivityHistoryCurrent(
  session: PiRpcSessionState | undefined,
  requestId: string,
): boolean {
  const request = session?.activityHistoryRequest;
  return Boolean(
    session &&
    request &&
    request.requestId === requestId &&
    request.connectionGeneration === session.connectionGeneration &&
    request.identityGeneration === (session.activityIdentityGeneration ?? 0),
  );
}

/** Called with entries as one accepted history fact, before display replacement. */
export function acceptActivityHistory(
  session: PiRpcSessionState,
  input: {
    requestId?: string;
    sessionPath?: string | null;
    activityRange?: PiSessionActivityRange | null;
  },
): boolean {
  const request = session.activityHistoryRequest;
  if (
    input.requestId &&
    (!isActivityHistoryCurrent(session, input.requestId) ||
      request?.sessionPath !== input.sessionPath)
  )
    return false;
  const range = input.activityRange;
  if (input.requestId && range && range.stopMessageId !== request?.stopMessageId) return false;
  if (
    session.activeSessionPath === input.sessionPath &&
    session.activityRuntimeSessionId &&
    range?.sessionId &&
    session.activityRuntimeSessionId !== range.sessionId
  )
    return false;
  const previous = session.activityRange;
  const samePath = !session.activeSessionPath || session.activeSessionPath === input.sessionPath;
  const sameIdentity =
    samePath && (!previous?.sessionId || previous.sessionId === range?.sessionId);
  // A complete persisted start supersedes connection-shell noise. Only accepted
  // same-identity activity after the read began can advance the restored end.
  const liveAfterRead = Boolean(
    request && (session.activityBoundarySequence ?? 0) > request.boundarySequence,
  );
  const provenSameIdentity =
    samePath &&
    Boolean(
      range?.sessionId &&
      (previous?.sessionId === range.sessionId ||
        session.activityRuntimeSessionId === range.sessionId),
    );
  const liveEnd =
    provenSameIdentity && liveAfterRead && range?.stopMessageId === null
      ? session.activityLiveEnd
      : undefined;
  if (!sameIdentity) resetActivityIdentity(session);
  session.activityRange = validActivityRange(range) ? { ...range } : null;
  if (session.activityRange && liveEnd !== undefined && liveEnd > session.activityRange.endMs!) {
    session.activityRange.endMs = liveEnd;
    session.activityRange.activityCount += 1;
  }
  session.activityHistoryRequest = undefined;
  return true;
}
