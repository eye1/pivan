import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import {
  attachmentOnlyLabel,
  isComposerSlashCommand,
  type QueuedInputMode,
} from "../application/inputCommands";
import { splitMessageLikes } from "../domain/messageLikes";
import { claimMessageLikes, messageLikeExcerpts, settleMessageLikes } from "./piMessageLikeState";
import { stripAttachmentSourceContext } from "../domain/piImageSourceContext";
import type { PiRpcSessionState, PiRpcState } from "./piRpcSlice";

export interface QueuedInput {
  requestId: string;
  mode: QueuedInputMode;
  text: string;
  questionnaireAnswerKey?: string;
  quickReplyKey?: string;
  imageCount?: number;
  fileCount?: number;
  status: "pending" | "queued" | "cancelling";
  cancelRequestId?: string;
  seen?: boolean;
}

export interface QueuedInputReturn {
  id: number;
  text: string;
  requestId?: string;
}

function giveBack(session: PiRpcSessionState, text: string, requestId?: string) {
  session.queuedInputReturnSeq = (session.queuedInputReturnSeq ?? 0) + 1;
  session.queuedInputReturn = {
    id: session.queuedInputReturnSeq,
    text,
    ...(requestId ? { requestId } : {}),
  };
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
): { started?: QueuedInput } | null {
  const entry = session.queuedInput;
  if (!entry || entry.requestId !== requestId) return null;
  if (disposition === "queued") {
    if (entry.status === "pending") entry.status = "queued";
    return {};
  }
  session.queuedInput = undefined;
  settleMessageLikes(
    session,
    disposition === "handled" ? "pending" : "sent",
    (id) => id === requestId,
  );
  if (disposition === "handled") {
    giveBack(session, entry.text, entry.requestId);
    return {};
  }
  return { started: entry };
}

function rejectQueuedInput(session: PiRpcSessionState, requestId: string) {
  const entry = session.queuedInput;
  if (!entry || entry.requestId !== requestId) return;
  session.queuedInput = undefined;
  giveBack(session, entry.text, entry.requestId);
}

function observeQueueCounts(
  session: PiRpcSessionState,
  counts: { steeringCount: number; followUpCount: number },
): QueuedInput | null {
  const entry = session.queuedInput;
  if (!entry) return null;
  const waiting = entry.mode === "steer" ? counts.steeringCount : counts.followUpCount;
  if (waiting > 0) {
    entry.seen = true;
    return null;
  }
  if (entry.status === "cancelling" || !entry.seen) return null;
  session.queuedInput = undefined;
  settleMessageLikes(session, "sent", (id) => id === entry.requestId);
  return entry;
}

function settleQueueClear(
  session: PiRpcSessionState,
  requestId: string,
  texts: readonly string[],
): { delivered?: QueuedInput } {
  const entry = session.queuedInput;
  const restored = texts.map((message) => {
    const { text, excerpts } = splitMessageLikes(message);
    return { text: stripAttachmentSourceContext(text), excerpts };
  });
  const expectedLikes = entry ? messageLikeExcerpts(session, entry.requestId) : [];
  const matched =
    entry &&
    restored.some(
      ({ text, excerpts }) =>
        text === entry.text &&
        excerpts.length === expectedLikes.length &&
        excerpts.every((excerpt, index) => excerpt === expectedLikes[index]),
    );
  const cancelled =
    entry && (entry.cancelRequestId === requestId || (matched && expectedLikes.length > 0));
  if (cancelled) {
    session.queuedInput = undefined;
    settleMessageLikes(session, matched ? "pending" : "sent", (id) => id === entry.requestId);
  }
  if (restored.length > 0) {
    giveBack(
      session,
      restored
        .map(({ text }) => text)
        .filter(Boolean)
        .join("\n\n"),
      cancelled && matched ? entry.requestId : undefined,
    );
  }
  return { delivered: cancelled && !matched && texts.length === 0 ? entry : undefined };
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
  settleMessageLikes(session, "sent", () => true);
}

type AddActivity = (session: PiRpcSessionState, entry: PiRpcActivityEntry) => void;
type SessionAction<T> = PayloadAction<{ sessionId: string } & T>;

export function createOperatorInputReducers(addActivity: AddActivity) {
  const userInput = (session: PiRpcSessionState, entry: QueuedInput) => {
    const imageCount = entry.imageCount ?? 0;
    addActivity(session, {
      type: "user-input",
      text: entry.text || attachmentOnlyLabel(imageCount, entry.fileCount),
      ...(entry.text && imageCount > 0 ? { imageCount } : {}),
      ...(entry.questionnaireAnswerKey
        ? { questionnaireAnswerKey: entry.questionnaireAnswerKey }
        : {}),
      ts: Date.now(),
    });
  };
  const status = (session: PiRpcSessionState, text: string) =>
    addActivity(session, { type: "status", status: text, ts: Date.now() });

  return {
    promptSubmitted(
      state: PiRpcState,
      action: SessionAction<{ requestId: string; likes?: boolean }>,
    ) {
      const { sessionId, requestId, likes } = action.payload;
      const session = state.sessions[sessionId];
      if (!session || session.isRunning) return;
      if (likes) claimMessageLikes(session, requestId);
      session.pendingInputId = requestId;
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
        if (queued.started) userInput(session, queued.started);
        return;
      }
      if (disposition !== "queued") {
        settleMessageLikes(
          session,
          disposition === "handled" ? "pending" : "sent",
          (id) => id === requestId,
        );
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
      action: SessionAction<{
        requestId: string;
        mode: QueuedInputMode;
        text: string;
        questionnaireAnswerKey?: string;
        quickReplyKey?: string;
        imageCount?: number;
        fileCount?: number;
      }>,
    ) {
      const { sessionId, imageCount, ...entry } = action.payload;
      const session = state.sessions[sessionId];
      if (session && !session.queuedInput) {
        if (!isComposerSlashCommand(entry.text)) claimMessageLikes(session, entry.requestId);
        session.queuedInput = {
          ...entry,
          ...(imageCount ? { imageCount } : {}),
          status: "pending",
        };
      }
    },

    queuedInputCancelRequested(
      state: PiRpcState,
      action: SessionAction<{ cancelRequestId: string }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      if (session) beginQueueCancel(session, action.payload.cancelRequestId);
    },

    promptRejected(state: PiRpcState, action: SessionAction<{ requestId: string }>) {
      const { sessionId, requestId } = action.payload;
      const session = state.sessions[sessionId];
      if (!session) return;
      rejectQueuedInput(session, requestId);
      settleMessageLikes(session, "pending", (id) => id === requestId);
    },

    queueUpdated(
      state: PiRpcState,
      action: SessionAction<{ steeringCount: number; followUpCount: number }>,
    ) {
      const session = state.sessions[action.payload.sessionId];
      const delivered = session ? observeQueueCounts(session, action.payload) : null;
      if (session && delivered) userInput(session, delivered);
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
      if (result.delivered) userInput(session, result.delivered);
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
