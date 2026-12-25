import { useCallback } from "react";
import { piRpcSendInput } from "../../../services/piRpc";
import { useAppStore } from "../../../store/hooks";
import type { AppDispatch } from "../../../store/store";
import { isComposerSlashCommand, submitComposerPrompt } from "../application/inputCommands";
import { messageLikeExcerpts } from "../state/piMessageLikeState";
import { promptRejected, promptSubmitted, userInputSent } from "../state/piRpcSlice";
import type { ComposerAttachment } from "./useComposerAttachments";

export function useSessionPromptSubmission({
  sessionId,
  dispatch,
  take,
  release,
  onPromptSubmit,
  fail,
}: {
  sessionId: string;
  dispatch: AppDispatch;
  take: (attachments: readonly ComposerAttachment[]) => void;
  release: (attachments: readonly ComposerAttachment[]) => void;
  onPromptSubmit?: () => void;
  fail: (error: unknown, action: string) => void;
}) {
  const store = useAppStore();
  const sendInput = useCallback<typeof piRpcSendInput>(
    (...args) => {
      const [id, text, images, operatorInput, requestId, mode, attachmentIds] = args;
      const excerpts = requestId
        ? messageLikeExcerpts(store.getState().piRpc.sessions[id], requestId)
        : [];
      return excerpts.length
        ? piRpcSendInput(id, text, images, operatorInput, requestId, mode, attachmentIds, excerpts)
        : piRpcSendInput(...args);
    },
    [store],
  );
  const submitPrompt = useCallback(
    (text: string, attachments: ComposerAttachment[], questionnaireAnswerKey?: string) => {
      const includeLikes = !isComposerSlashCommand(text);
      void submitComposerPrompt(
        { sessionId, text, attachments },
        {
          clearAttachments: () => take(attachments),
          beforeSubmit: onPromptSubmit,
          newRequestId: () => crypto.randomUUID(),
          record: (text, requestId, imageCount) => {
            dispatch(userInputSent({ sessionId, text, questionnaireAnswerKey, imageCount }));
            dispatch(promptSubmitted({ sessionId, requestId, likes: includeLikes }));
          },
          send: async (...args) => {
            try {
              await sendInput(...args);
            } catch (error) {
              const requestId = args[4];
              if (requestId) dispatch(promptRejected({ sessionId, requestId }));
              throw error;
            }
          },
          fail,
          release,
        },
      );
    },
    [dispatch, fail, onPromptSubmit, release, sendInput, sessionId, take],
  );
  return { sendInput, submitPrompt };
}
