import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { piRpcSendInput, piRpcSendRaw } from "../../../services/piRpc";
import {
  piImageAttachmentRefs,
  type PendingPiImageAttachment,
} from "../../../services/piImageAttachments";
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

export interface QueuedAttachmentOwner {
  restore: (attachments: readonly PendingPiImageAttachment[]) => void;
  release: (attachments: readonly PendingPiImageAttachment[]) => void;
}

export function useQueuedInput({
  sessionId,
  session,
  dispatch,
  inputText,
  setInputText,
  inputRef,
  attachmentOwner,
}: {
  sessionId: string;
  session?: { queuedInput?: QueuedInput; queuedInputReturn?: QueuedInputReturn } | null;
  dispatch: AppDispatch;
  inputText: string;
  setInputText: (text: string) => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  attachmentOwner: QueuedAttachmentOwner;
}) {
  const { queuedInput, queuedInputReturn } = session ?? {};
  const [notice, setNotice] = useState<string | null>(null);
  const appliedReturnRef = useRef(0);
  const heldRef = useRef(new Map<string, PendingPiImageAttachment[]>());
  const ownerRef = useRef(attachmentOwner);

  useEffect(() => {
    ownerRef.current = attachmentOwner;
  }, [attachmentOwner]);

  useEffect(() => {
    const held = heldRef.current;
    for (const [requestId, attachments] of [...held]) {
      if (queuedInput?.requestId === requestId) continue;
      held.delete(requestId);
      if (queuedInputReturn?.requestId === requestId) ownerRef.current.restore(attachments);
      else ownerRef.current.release(attachments);
    }
  }, [queuedInput?.requestId, queuedInputReturn]);

  useEffect(() => {
    const held = heldRef.current;
    return () => {
      const attachments = [...held.values()].flat();
      held.clear();
      ownerRef.current.release(attachments);
    };
  }, [sessionId]);

  useEffect(() => {
    if (!queuedInputReturn || queuedInputReturn.id <= appliedReturnRef.current) return;
    appliedReturnRef.current = queuedInputReturn.id;
    dispatch(queuedInputReturnConsumed({ sessionId, id: queuedInputReturn.id }));
    setInputText([queuedInputReturn.text, inputText].filter((part) => part.trim()).join("\n\n"));
    inputRef.current?.focus();
  }, [dispatch, inputRef, inputText, queuedInputReturn, sessionId, setInputText]);

  const diagnose = useCallback(
    (error: unknown, action: string) =>
      dispatch(sessionDiagnostic({ sessionId, message: formatError(error, action) })),
    [dispatch, sessionId],
  );

  const queueMessage = useCallback(
    (
      text: string,
      mode: QueuedInputMode,
      attachments: readonly PendingPiImageAttachment[] = [],
    ): boolean => {
      if (queuedInput) {
        setNotice(ALREADY_QUEUED_HINT);
        return false;
      }
      const requestId = crypto.randomUUID();
      setNotice(null);
      if (attachments.length > 0) heldRef.current.set(requestId, [...attachments]);
      dispatch(
        queuedInputRequested({
          sessionId,
          requestId,
          mode,
          text,
          ...(attachments.length > 0 ? { imageCount: attachments.length } : {}),
        }),
      );
      setInputText("");
      const images = attachments.length > 0 ? piImageAttachmentRefs(attachments) : undefined;
      void Promise.resolve(piRpcSendInput(sessionId, text, images, true, requestId, mode)).catch(
        (error: unknown) => {
          dispatch(queuedInputRejected({ sessionId, requestId }));
          diagnose(error, "queue Pi input");
        },
      );
      return true;
    },
    [diagnose, dispatch, queuedInput, sessionId, setInputText],
  );

  const cancelQueued = useCallback((): boolean => {
    if (!queuedInput) return false;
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
