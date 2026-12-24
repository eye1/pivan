import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import { sendComposerQuestionnaire, sendComposerQuickReply } from "../application/inputCommands";
import type { ComposerAttachment } from "./useComposerAttachments";
import type { QueuedInputControls } from "./useQueuedInput";

export function useTranscriptReplies({
  sessionId,
  session,
  availability,
  active,
  preparing,
  queue,
  isPreparing,
  attachments,
  prompt,
  take,
}: {
  sessionId: string;
  session: object | null | undefined;
  availability: { canSend: boolean; isRunning: boolean; isCompacting: boolean };
  active: boolean;
  preparing: boolean;
  queue: QueuedInputControls;
  isPreparing: () => boolean;
  attachments: RefObject<ComposerAttachment[]>;
  prompt: (
    text: string,
    attachments: ComposerAttachment[],
    questionnaireAnswerKey?: string,
  ) => void;
  take: (attachments: readonly ComposerAttachment[]) => void;
}) {
  const lastQuickReply = useRef<{ sessionId: string; snapshot: typeof session } | null>(null);

  function handleQuickReply(label: string, key: string) {
    const last = lastQuickReply.current;
    if (isPreparing() || (last?.sessionId === sessionId && last.snapshot === session)) return false;
    lastQuickReply.current = { sessionId, snapshot: session };
    const sent = sendComposerQuickReply(
      label,
      key,
      { ...availability, queueOccupied: Boolean(queue.entry) },
      { prompt, queue: queue.queueMessage },
    );
    if (!sent) lastQuickReply.current = null;
    return sent;
  }

  function handleQuestionnaireAnswers(
    message: string,
    questionnaireAnswerKey: string,
    confirmation: boolean,
  ) {
    if (isPreparing()) return false;
    return sendComposerQuestionnaire(
      message,
      { ...availability, confirmation, questionnaireAnswerKey },
      attachments.current,
      { prompt, queue: queue.queueMessage, take },
    );
  }

  const quickReplyRef = useRef<typeof handleQuickReply | null>(null);
  const questionnaireRef = useRef<typeof handleQuestionnaireAnswers | null>(null);
  const canReply =
    active && availability.canSend && !availability.isCompacting && !preparing && !queue.entry;
  useLayoutEffect(() => {
    quickReplyRef.current = canReply ? handleQuickReply : null;
    questionnaireRef.current = active ? handleQuestionnaireAnswers : null;
  });
  const quickReply = useCallback(
    (label: string, key: string) => quickReplyRef.current?.(label, key) ?? false,
    [],
  );
  const questionnaire = useCallback(
    (message: string, key: string, confirmation: boolean) =>
      questionnaireRef.current?.(message, key, confirmation) ?? false,
    [],
  );
  return {
    onQuickReply: canReply ? quickReply : undefined,
    onSubmitQuestionnaireAnswers: preparing ? undefined : questionnaire,
  };
}
