import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MutableRefObject,
} from "react";
import {
  createCompactionRequestTracker,
  type CompactionRequestTracker,
  type PiCommandAction,
} from "../../../shared/pi";
import {
  composerCompactionPorts,
  executeSessionCommand,
  sendComposerInput,
  sendComposerQuestionnaire,
  submitComposerPrompt,
  type QueuedInputMode,
} from "../application/inputCommands";
import type { QueuedAttachmentOwner } from "../application/composerAttachments";
import { useComposerAttachments, type ComposerAttachment } from "./useComposerAttachments";
import {
  navigatePromptHistory,
  promptHistoryPriority,
  retainPromptHistoryPosition,
  type PromptHistoryPosition,
} from "../domain/piPromptHistory";
import { piRpcSendAbort, piRpcSendInput, piRpcSendRaw } from "../../../services/piRpc";
import { formatError } from "../../../lib/format";
import { useQueuedInput } from "./useQueuedInput";
import type { AppDispatch } from "../../../store/store";
import {
  sessionError,
  sessionDiagnostic,
  turnAborted,
  turnRunning,
  promptSubmitted,
  userInputSent,
} from "../state/piRpcSlice";

interface AutocompleteController {
  handleAutocompleteKeyDown: (
    event: KeyboardEvent,
    send: (forceText?: string) => void,
    setInputText: (text: string) => void,
  ) => boolean;
}

interface UsePiHarnessInputControllerArgs {
  sessionId: string;
  attachmentIdentity?: string;
  dropEnabled?: boolean;
  inputText: string;
  setInputText: (text: string) => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  compactionRequests?: CompactionRequestTracker;
  isRunning: boolean;
  isRecoveringConnection?: boolean;
  session?: Parameters<typeof useQueuedInput>[0]["session"];
  canSend?: boolean;
  isCompacting: boolean;
  setIsCompacting: (compacting: boolean) => void;
  setCompactionLabel: (label: string | null) => void;
  dispatch: AppDispatch;
  autocomplete: AutocompleteController;
  promptHistoryEntries: readonly string[];
  onRename?: (name: string) => void | Promise<void>;
  onOpenUi: (target: "settings" | "model-picker") => void;
  onPromptSubmit?: () => void;
  onAuthCommand?: (command: { mode: "login" | "logout"; providerRef?: string }) => void;
}

export function usePiHarnessInputController({
  sessionId,
  attachmentIdentity = sessionId,
  dropEnabled = false,
  inputText,
  setInputText,
  inputRef,
  compactionRequests,
  isRunning,
  isRecoveringConnection = false,
  session,
  canSend = true,
  isCompacting,
  setIsCompacting,
  setCompactionLabel,
  dispatch,
  autocomplete,
  promptHistoryEntries,
  onRename,
  onOpenUi,
  onPromptSubmit,
  onAuthCommand,
}: UsePiHarnessInputControllerArgs) {
  const [fallbackCompactionRequests] = useState(createCompactionRequestTracker);
  const compactRequests = compactionRequests ?? fallbackCompactionRequests;
  const historyPosition = useRef<PromptHistoryPosition>(null);

  const moveInputCaretToEnd = useCallback(() => {
    const input = inputRef.current;
    window.requestAnimationFrame(() => {
      if (!input || inputRef.current !== input) return;
      input.selectionStart = input.value.length;
      input.selectionEnd = input.value.length;
    });
  }, [inputRef]);

  const resetPromptHistoryNavigation = useCallback(() => {
    historyPosition.current = null;
  }, []);

  useEffect(() => {
    resetPromptHistoryNavigation();
  }, [resetPromptHistoryNavigation, sessionId]);

  useEffect(() => {
    historyPosition.current = retainPromptHistoryPosition(
      historyPosition.current,
      promptHistoryEntries.length,
    );
  }, [promptHistoryEntries.length]);

  const surfaceRpcSendFailure = useCallback(
    (error: unknown, action: string) => {
      setIsCompacting(false);
      setCompactionLabel(null);
      dispatch(sessionError({ sessionId, message: formatError(error, action) }));
    },
    [dispatch, sessionId, setCompactionLabel, setIsCompacting],
  );

  const surfaceAttachmentError = useCallback(
    (error: unknown, action: string) => {
      dispatch(sessionError({ sessionId, message: formatError(error, action), quiet: true }));
    },
    [dispatch, sessionId],
  );

  const {
    attachments,
    current: pendingAttachments,
    restore,
    release,
    remove: handleRemoveImageAttachment,
    take,
    paste: handlePaste,
    hasUnsentAttachments,
    drop: { status: dropStatus, preparing: dropPreparing, isPreparing, discardPreparation },
  } = useComposerAttachments({
    sessionId,
    identity: attachmentIdentity,
    dropEnabled: canSend && dropEnabled,
    inputRef,
    onError: surfaceAttachmentError,
  });

  const handlePromptHistoryNavigation = useCallback(
    (event: KeyboardEvent): boolean => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
      const step = navigatePromptHistory(
        promptHistoryEntries,
        historyPosition.current,
        event.key,
        inputText,
      );
      if (!step) return false;
      event.preventDefault();
      historyPosition.current = step.position;
      setInputText(step.text);
      moveInputCaretToEnd();
      return true;
    },
    [inputText, moveInputCaretToEnd, promptHistoryEntries, setInputText],
  );

  const executeAction = useCallback(
    (action: PiCommandAction | null) => {
      executeSessionCommand(action, {
        sendRaw: (json) => piRpcSendRaw(sessionId, json),
        ...composerCompactionPorts(compactRequests, {
          newRequestId: () => crypto.randomUUID(),
          setCompacting: (compacting, label) => {
            setIsCompacting(compacting);
            setCompactionLabel(label);
          },
          diagnose: (error, action) =>
            dispatch(sessionDiagnostic({ sessionId, message: formatError(error, action) })),
        }),
        turnStarted: () => dispatch(turnRunning(sessionId)),
        inputRecorded: (text) => dispatch(userInputSent({ sessionId, text })),
        rejected: (message) => dispatch(sessionError({ sessionId, message, quiet: true })),
        failed: surfaceRpcSendFailure,
        rename: onRename,
        renameFailed: (error) =>
          dispatch(
            sessionError({
              sessionId,
              message: formatError(error, "rename AI session"),
              quiet: false,
            }),
          ),
        openUi: onOpenUi,
        requestAuth: onAuthCommand,
      });
    },
    [
      compactRequests,
      dispatch,
      onAuthCommand,
      onRename,
      onOpenUi,
      sessionId,
      setCompactionLabel,
      setIsCompacting,
      surfaceRpcSendFailure,
    ],
  );

  const clearAttachments = useCallback(() => take(), [take]);

  const submitPrompt = useCallback(
    (text: string, attachments: ComposerAttachment[]) => {
      void submitComposerPrompt(
        { sessionId, text, attachments },
        {
          clearAttachments: () => take(attachments),
          beforeSubmit: onPromptSubmit,
          newRequestId: () => crypto.randomUUID(),
          record: (text, requestId, imageCount) => {
            dispatch(userInputSent({ sessionId, text, ...(imageCount ? { imageCount } : {}) }));
            dispatch(promptSubmitted({ sessionId, requestId }));
          },
          send: piRpcSendInput,
          fail: surfaceRpcSendFailure,
          release,
        },
      );
    },
    [release, take, dispatch, onPromptSubmit, sessionId, surfaceRpcSendFailure],
  );

  const queuedAttachmentOwner = useMemo<QueuedAttachmentOwner<ComposerAttachment>>(
    () => ({ restore, release }),
    [restore, release],
  );

  const queue = useQueuedInput({
    sessionId,
    session,
    dispatch,
    inputText,
    setInputText,
    inputRef,
    identity: attachmentIdentity,
    attachmentOwner: queuedAttachmentOwner,
  });

  const { queueMessage, cancelQueued } = queue;

  const handleQuestionnaireAnswers = useCallback(
    (message: string, confirmation = false) => {
      if (isPreparing()) return false;
      const images = pendingAttachments.current.filter((item) => item.mimeType);
      return sendComposerQuestionnaire(
        message,
        { canSend, isRunning, isCompacting, confirmation },
        {
          submit: (text) => submitPrompt(text, images),
          queueFollowUp: (text) => {
            if (!queueMessage(text, "followUp", images, { preserveDraft: true })) return false;
            take(images);
            return true;
          },
        },
      );
    },
    [
      canSend,
      isRunning,
      isCompacting,
      isPreparing,
      pendingAttachments,
      queueMessage,
      submitPrompt,
      take,
    ],
  );

  const handleSend = useCallback(
    (forceText?: string, queueMode: QueuedInputMode = "followUp") => {
      if (isPreparing()) return false;
      return sendComposerInput(
        {
          raw: forceText ?? inputText,
          queueMode,
          attachments: pendingAttachments.current,
          canSend,
          isRunning,
          isCompacting,
        },
        {
          clearDraft: () => setInputText(""),
          clearAttachments,
          resetHistory: resetPromptHistoryNavigation,
          queue: queueMessage,
          command: executeAction,
          prompt: submitPrompt,
          reject: (message) => dispatch(sessionError({ sessionId, message, quiet: true })),
        },
      );
    },
    [
      canSend,
      clearAttachments,
      isPreparing,
      pendingAttachments,
      dispatch,
      executeAction,
      inputText,
      isCompacting,
      isRunning,
      queueMessage,
      resetPromptHistoryNavigation,
      sessionId,
      setInputText,
      submitPrompt,
    ],
  );

  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string; text?: string }>).detail;
      if (detail?.sessionId !== sessionId || !detail.text) return;
      if (handleSend(detail.text)) event.preventDefault();
    };
    window.addEventListener("pivan-dev-bridge-send-pi-input", listener);
    return () => window.removeEventListener("pivan-dev-bridge-send-pi-input", listener);
  }, [handleSend, sessionId]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      const historyPriority = () =>
        promptHistoryPriority(
          event.key,
          historyPosition.current,
          inputText,
          (event.currentTarget as HTMLTextAreaElement).selectionStart,
        );
      if (historyPriority() === "before-autocomplete" && handlePromptHistoryNavigation(event))
        return;
      if (autocomplete.handleAutocompleteKeyDown(event, handleSend, setInputText)) return;
      if (historyPriority() && handlePromptHistoryNavigation(event)) return;
      if (event.key.toLowerCase() === "c" && event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.currentTarget as HTMLTextAreaElement;
        const hasInputSelection = target.selectionStart !== target.selectionEnd;
        const hasWindowSelection = Boolean(window.getSelection()?.toString());
        if (hasInputSelection || hasWindowSelection) return;
        event.preventDefault();
        if (isRunning || isCompacting || isRecoveringConnection) {
          void piRpcSendAbort(sessionId);
          dispatch(turnAborted(sessionId));
          return;
        }
        if (inputText.length > 0) setInputText("");
        discardPreparation();
        release(pendingAttachments.current);
        clearAttachments();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (cancelQueued()) return;
        if (isRunning || isRecoveringConnection) {
          void piRpcSendAbort(sessionId);
          dispatch(turnAborted(sessionId));
        }
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        handleSend(
          undefined,
          event.altKey && !event.metaKey && !event.ctrlKey ? "steer" : "followUp",
        );
      }
    },
    [
      autocomplete,
      cancelQueued,
      dispatch,
      handlePromptHistoryNavigation,
      clearAttachments,
      discardPreparation,
      handleSend,
      inputText,
      isCompacting,
      isRecoveringConnection,
      isRunning,
      pendingAttachments,
      release,
      sessionId,
      setInputText,
    ],
  );

  return {
    handleSend,
    handleQuestionnaireAnswers,
    handleKeyDown,
    handlePaste,
    handleRemoveImageAttachment,
    hasUnsentAttachments,
    inputBarState: { attachments, queue, dropStatus, dropPreparing },
  };
}
