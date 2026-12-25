import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { piRpcSendRaw, type piRpcSendInput } from "../../../services/piRpc";
import { useAppStore } from "../../../store/hooks";
import type { ComposerAttachment } from "./useComposerAttachments";
import { formatError } from "../../../lib/format";
import type { AppDispatch } from "../../../store/store";
import {
  createQueuedAttachmentHold,
  type QueuedAttachmentOwner,
} from "../application/composerAttachments";
import type { QueuedInputMode } from "../application/inputCommands";
import {
  cancelQueuedInput,
  requestQueuedInput,
  restoreQueuedDraft,
} from "../application/queuedInput";
import type { QueuedInput, QueuedInputReturn } from "../state/piOperatorInputState";
import {
  queueClearFailed,
  queuedInputCancelRequested,
  promptRejected,
  queuedInputRequested,
  queuedInputReturnConsumed,
  sessionDiagnostic,
} from "../state/piRpcSlice";

export type QueuedInputControls = ReturnType<typeof useQueuedInput>;

export function useQueuedInput({
  sessionId,
  identity,
  session,
  dispatch,
  inputText,
  setInputText,
  inputRef,
  attachmentOwner,
  sendInput,
}: {
  sessionId: string;
  identity: string;
  session?: { queuedInput?: QueuedInput; queuedInputReturn?: QueuedInputReturn } | null;
  dispatch: AppDispatch;
  inputText: string;
  setInputText: (text: string) => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  attachmentOwner: QueuedAttachmentOwner<ComposerAttachment>;
  sendInput: typeof piRpcSendInput;
}) {
  const store = useAppStore();
  const { queuedInput, queuedInputReturn } = session ?? {};
  const [notice, setNotice] = useState<string | null>(null);
  const appliedReturnRef = useRef(0);
  const [held] = useState(createQueuedAttachmentHold<ComposerAttachment>);
  const ownerRef = useRef(attachmentOwner);

  useEffect(() => {
    ownerRef.current = attachmentOwner;
  }, [attachmentOwner]);

  useEffect(() => {
    held.settle(queuedInput?.requestId, queuedInputReturn?.requestId, ownerRef.current);
  }, [held, queuedInput?.requestId, queuedInputReturn]);

  useEffect(() => {
    return () => held.releaseAll(ownerRef.current.release);
  }, [held, identity, sessionId]);

  useEffect(() => {
    if (!queuedInputReturn || queuedInputReturn.id <= appliedReturnRef.current) return;
    appliedReturnRef.current = queuedInputReturn.id;
    dispatch(queuedInputReturnConsumed({ sessionId, id: queuedInputReturn.id }));
    setInputText(restoreQueuedDraft(queuedInputReturn.text, inputText));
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
      attachments: readonly ComposerAttachment[] = [],
      {
        preserveDraft = false,
        questionnaireAnswerKey,
        quickReplyKey,
      }: { preserveDraft?: boolean; questionnaireAnswerKey?: string; quickReplyKey?: string } = {},
    ) =>
      requestQueuedInput(
        {
          occupied: Boolean(store.getState().piRpc.sessions[sessionId]?.queuedInput),
          text,
          mode,
          attachments,
        },
        {
          newRequestId: () => crypto.randomUUID(),
          notice: setNotice,
          hold: held.hold,
          record: (input) =>
            dispatch(
              queuedInputRequested({ sessionId, ...input, questionnaireAnswerKey, quickReplyKey }),
            ),
          clearDraft: () => {
            if (!preserveDraft) setInputText("");
          },
          send: (text, images, id, mode, attachmentIds) =>
            attachmentIds
              ? sendInput(sessionId, text, images, true, id, mode, attachmentIds)
              : sendInput(sessionId, text, images, true, id, mode),
          rejected: (requestId, error) => {
            dispatch(promptRejected({ sessionId, requestId }));
            diagnose(error, "queue Pi input");
          },
        },
      ),
    [diagnose, dispatch, held, sendInput, sessionId, setInputText, store],
  );

  const cancelQueued = useCallback(
    () =>
      cancelQueuedInput(queuedInput?.status, {
        newRequestId: () => crypto.randomUUID(),
        clearNotice: () => setNotice(null),
        record: (cancelRequestId) =>
          dispatch(queuedInputCancelRequested({ sessionId, cancelRequestId })),
        send: (json) => piRpcSendRaw(sessionId, json),
        rejected: (requestId, error) => {
          dispatch(queueClearFailed({ sessionId, requestId }));
          diagnose(error, "cancel queued Pi input");
        },
      }),
    [diagnose, dispatch, queuedInput?.status, sessionId],
  );

  return { entry: queuedInput, notice: queuedInput ? notice : null, queueMessage, cancelQueued };
}
