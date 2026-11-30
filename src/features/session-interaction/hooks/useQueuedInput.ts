import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { piRpcSendInput, piRpcSendRaw } from "../../../services/piRpc";
import { formatError } from "../../../lib/format";
import type { AppDispatch } from "../../../store/store";
import type {
  QueuedInput,
  QueuedInputMode,
  QueuedInputReturn,
} from "../state/piOperatorInputState";
import {
  queueClearFailed,
  queuedInputCancelRequested,
  queuedInputRejected,
  queuedInputRequested,
  queuedInputReturnConsumed,
  sessionDiagnostic,
} from "../state/piRpcSlice";

const ALREADY_QUEUED_HINT = "One message is already queued — edit or press Esc to cancel it.";

export type QueuedInputControls = ReturnType<typeof useQueuedInput>;

/**
 * Queue one operator message while a turn runs, and take it back again.
 * Pi's queue is the source of truth; this hook only sends commands and hands
 * returned text back to the composer.
 */
export function useQueuedInput({
  sessionId,
  session,
  dispatch,
  inputText,
  setInputText,
  inputRef,
}: {
  sessionId: string;
  /** The session's Redux facts; the panel owns the selector. */
  session?: { queuedInput?: QueuedInput; queuedInputReturn?: QueuedInputReturn } | null;
  dispatch: AppDispatch;
  inputText: string;
  setInputText: (text: string) => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
}) {
  const { queuedInput, queuedInputReturn } = session ?? {};
  const [notice, setNotice] = useState<string | null>(null);
  const appliedReturnRef = useRef(0);

  // A cancel, refusal or already-handled reply hands text back once. Never drop a draft.
  useEffect(() => {
    // Each hand-back applies once, even if its consumption is still in flight.
    if (!queuedInputReturn || queuedInputReturn.id <= appliedReturnRef.current) return;
    appliedReturnRef.current = queuedInputReturn.id;
    dispatch(queuedInputReturnConsumed({ sessionId, id: queuedInputReturn.id }));
    setInputText(
      inputText.trim() ? `${queuedInputReturn.text}\n\n${inputText}` : queuedInputReturn.text,
    );
    inputRef.current?.focus();
  }, [dispatch, inputRef, inputText, queuedInputReturn, sessionId, setInputText]);

  const diagnose = useCallback(
    (error: unknown, action: string) =>
      dispatch(sessionDiagnostic({ sessionId, message: formatError(error, action) })),
    [dispatch, sessionId],
  );

  /** Returns true when the composer text was taken (queued or refused with a hint). */
  const queueMessage = useCallback(
    (text: string, mode: QueuedInputMode): boolean => {
      if (queuedInput) {
        setNotice(ALREADY_QUEUED_HINT);
        return false;
      }
      const requestId = crypto.randomUUID();
      setNotice(null);
      dispatch(queuedInputRequested({ sessionId, requestId, mode, text }));
      setInputText("");
      void Promise.resolve(piRpcSendInput(sessionId, text, undefined, true, requestId, mode)).catch(
        (error: unknown) => {
          dispatch(queuedInputRejected({ sessionId, requestId }));
          diagnose(error, "queue Pi input");
        },
      );
      return true;
    },
    [diagnose, dispatch, queuedInput, sessionId, setInputText],
  );

  /** Esc and Edit share this: the message leaves Pi's queue and returns to the composer. */
  const cancelQueued = useCallback((): boolean => {
    if (!queuedInput) return false;
    // Pending or already cancelling: swallow the key so it cannot abort the run by accident.
    if (queuedInput.status !== "queued") return true;
    const cancelRequestId = crypto.randomUUID();
    setNotice(null);
    dispatch(queuedInputCancelRequested({ sessionId, cancelRequestId }));
    void Promise.resolve(
      piRpcSendRaw(sessionId, JSON.stringify({ id: cancelRequestId, type: "clear_queue" })),
    ).catch((error: unknown) => {
      dispatch(queueClearFailed({ sessionId, requestId: cancelRequestId }));
      diagnose(error, "cancel queued Pi input");
    });
    return true;
  }, [diagnose, dispatch, queuedInput, sessionId]);

  return { entry: queuedInput, notice: queuedInput ? notice : null, queueMessage, cancelQueued };
}
