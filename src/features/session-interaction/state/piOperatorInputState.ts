import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

export type QueuedInputMode = "followUp" | "steer";

export interface QueuedInput {
  requestId: string;
  mode: QueuedInputMode;
  text: string;
  status: "pending" | "queued" | "cancelling";
  cancelRequestId?: string;
  seen?: boolean;
}

export interface QueuedInputReturn {
  id: number;
  text: string;
}

function giveBack(session: PiRpcSessionState, text: string) {
  session.queuedInputReturnSeq = (session.queuedInputReturnSeq ?? 0) + 1;
  session.queuedInputReturn = { id: session.queuedInputReturnSeq, text };
}

function beginQueueCancel(session: PiRpcSessionState, cancelRequestId: string): boolean {
  const entry = session.queuedInput;
  if (!entry || entry.status === "cancelling") return false;
  entry.status = "cancelling";
  entry.cancelRequestId = cancelRequestId;
  return true;
}

function settleQueuedDisposition(
  session: PiRpcSessionState,
  requestId: string,
  disposition: "started" | "queued" | "handled",
): { started?: string } | null {
  const entry = session.queuedInput;
  if (!entry || entry.requestId !== requestId) return null;
  if (disposition === "queued") {
    if (entry.status === "pending") entry.status = "queued";
    return {};
  }
  session.queuedInput = undefined;
  if (disposition === "handled") {
    giveBack(session, entry.text);
    return {};
  }
  return { started: entry.text };
}

function rejectQueuedInput(session: PiRpcSessionState, requestId: string) {
  const entry = session.queuedInput;
  if (!entry || entry.requestId !== requestId) return;
  session.queuedInput = undefined;
  giveBack(session, entry.text);
}

function observeQueueCounts(
  session: PiRpcSessionState,
  counts: { steeringCount: number; followUpCount: number },
): string | null {
  const entry = session.queuedInput;
  if (!entry) return null;
  const waiting = entry.mode === "steer" ? counts.steeringCount : counts.followUpCount;
  if (waiting > 0) {
    entry.seen = true;
    return null;
  }
  if (entry.status === "cancelling" || !entry.seen) return null;
  session.queuedInput = undefined;
  return entry.text;
}

function settleQueueClear(
  session: PiRpcSessionState,
  requestId: string,
  texts: readonly string[],
): { delivered?: string; restoredCount: number } {
  const entry = session.queuedInput;
  const ours = entry?.cancelRequestId === requestId;
  if (ours) session.queuedInput = undefined;
  if (texts.length > 0) {
    giveBack(session, texts.join("\n\n"));
    return { restoredCount: texts.length };
  }
  return { delivered: ours ? entry?.text : undefined, restoredCount: 0 };
}

function failQueueClear(session: PiRpcSessionState, requestId: string) {
  const entry = session.queuedInput;
  if (entry?.cancelRequestId !== requestId) return;
  entry.status = "queued";
  entry.cancelRequestId = undefined;
}

function consumeQueuedInputReturn(session: PiRpcSessionState, id: number) {
  if (session.queuedInputReturn?.id === id) session.queuedInputReturn = undefined;
}

export function resetQueuedInput(session: PiRpcSessionState) {
  session.queuedInput = undefined;
}

type AddActivity = (session: PiRpcSessionState, entry: PiRpcActivityEntry) => void;
type SessionAction<T> = PayloadAction<{ sessionId: string } & T>;

export function createOperatorInputReducers(addActivity: AddActivity) {
  const userInput = (session: PiRpcSessionState, text: string) =>
    addActivity(session, { type: "user-input", text, ts: Date.now() });
  const status = (session: PiRpcSessionState, text: string) =>
    addActivity(session, { type: "status", status: text, ts: Date.now() });

  return {
    promptSubmitted(state: PiRpcState, action: SessionAction<{ requestId: string }>) {
      const session = state.sessions[action.payload.sessionId];
      if (!session || session.isRunning) return;
      session.pendingInputId = action.payload.requestId;
      session.isRunning = true;
      session.status = "running";
    },

    inputDispositionReceived(
      state: PiRpcState,
      action: SessionAction<{
        requestId: string;
        disposition: "started" | "queued" | "handled";
      }>,
    ) {
      const { sessionId, requestId, disposition } = action.payload;
      const session = state.sessions[sessionId];
      if (!session) return;
      const queued = settleQueuedDisposition(session, requestId, disposition);
      if (queued) {
        if (queued.started !== undefined) userInput(session, queued.started);
        return;
      }
      if (session.pendingInputId !== requestId) return;
      session.pendingInputId = undefined;
      if (disposition === "handled") {
        session.isRunning = false;
        session.status = session.error ? "error" : "idle";
      }
    },

    queuedInputRequested(
      state: PiRpcState,
      action: SessionAction<{ requestId: string; mode: QueuedInputMode; text: string }>,
    ) {
      const { sessionId, ...entry } = action.payload;
      const session = state.sessions[sessionId];
      if (session && !session.queuedInput) session.queuedInput = { ...entry, status: "pending" };
    },

    queuedInputCancelRequested(
      state: PiRpcState,
      action: SessionAction<{ cancelRequestId: string }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      if (session) beginQueueCancel(session, action.payload.cancelRequestId);
    },

    queuedInputRejected(state: PiRpcState, action: SessionAction<{ requestId: string }>) {
      const session = state.sessions[action.payload.sessionId];
      if (session) rejectQueuedInput(session, action.payload.requestId);
    },

    queueUpdated(
      state: PiRpcState,
      action: SessionAction<{ steeringCount: number; followUpCount: number }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      const delivered = session ? observeQueueCounts(session, action.payload) : null;
      if (session && delivered !== null) userInput(session, delivered);
    },

    queueCleared(
      state: PiRpcState,
      action: SessionAction<{ requestId: string; steering: string[]; followUp: string[] }>,
    ) {
      const { sessionId, requestId, steering, followUp } = action.payload;
      const session = state.sessions[sessionId];
      if (!session) return;
      const texts = [...steering, ...followUp];
      const result = settleQueueClear(session, requestId, texts);
      if (result.delivered !== undefined) userInput(session, result.delivered);
      if (texts.length === 0) status(session, "Queued message was already sent");
      else if (texts.length > 1)
        status(session, `Restored ${texts.length} queued messages to the composer`);
    },

    queueClearFailed(state: PiRpcState, action: SessionAction<{ requestId: string }>) {
      const session = state.sessions[action.payload.sessionId];
      if (session) failQueueClear(session, action.payload.requestId);
    },

    queuedInputReturnConsumed(state: PiRpcState, action: SessionAction<{ id: number }>) {
      const session = state.sessions[action.payload.sessionId];
      if (session) consumeQueuedInputReturn(session, action.payload.id);
    },
  };
}
