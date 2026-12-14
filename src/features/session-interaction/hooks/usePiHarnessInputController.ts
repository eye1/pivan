import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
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
import {
  prepareComposerAttachments,
  type QueuedAttachmentOwner,
} from "../application/composerAttachments";
import {
  navigatePromptHistory,
  promptHistoryPriority,
  retainPromptHistoryPosition,
  type PromptHistoryPosition,
} from "../domain/piPromptHistory";
import {
  piRpcDeleteTempImageAttachment,
  piRpcSendAbort,
  piRpcSendInput,
  piRpcSendRaw,
} from "../../../services/piRpc";
import { formatError } from "../../../lib/format";
import { useQueuedInput } from "./useQueuedInput";
import {
  createPendingPiImageAttachment,
  imageFilesFromClipboardPaste,
  type PendingPiImageAttachment,
} from "../../../services/piImageAttachments";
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
  onRequestSettings: () => void;
  onPromptSubmit?: () => void;
  onAuthCommand?: (command: { mode: "login" | "logout"; providerRef?: string }) => void;
}

export function usePiHarnessInputController({
  sessionId,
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
  onRequestSettings,
  onPromptSubmit,
  onAuthCommand,
}: UsePiHarnessInputControllerArgs) {
  const [fallbackCompactionRequests] = useState(createCompactionRequestTracker);
  const compactRequests = compactionRequests ?? fallbackCompactionRequests;
  const historyPosition = useRef<PromptHistoryPosition>(null);
  const [pendingImageAttachments, setPendingImageAttachments] = useState<
    PendingPiImageAttachment[]
  >([]);
  const pendingImageAttachmentsRef = useRef<PendingPiImageAttachment[]>([]);
  // The ref is the synchronous source of truth, so a send right after a paste sees the
  // attachment before React renders it; state only drives rendering.
  const updatePendingImageAttachments = useCallback(
    (update: (current: PendingPiImageAttachment[]) => PendingPiImageAttachment[]) => {
      const next = update(pendingImageAttachmentsRef.current);
      pendingImageAttachmentsRef.current = next;
      setPendingImageAttachments(next);
    },
    [],
  );
  const pasteGenerationRef = useRef(0);
  const cleanupImageAttachmentRef = useRef<(attachment: PendingPiImageAttachment) => void>(
    () => {},
  );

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

  const cleanupImageAttachment = useCallback(
    (attachment: PendingPiImageAttachment) => {
      URL.revokeObjectURL(attachment.previewUrl);
      void Promise.resolve(piRpcDeleteTempImageAttachment(attachment.tempPath)).catch(
        (error: unknown) => {
          surfaceAttachmentError(error, "clean up pasted image attachment");
        },
      );
    },
    [surfaceAttachmentError],
  );

  const cleanupImageAttachments = useCallback(
    (attachments: readonly PendingPiImageAttachment[]) => {
      attachments.forEach(cleanupImageAttachment);
    },
    [cleanupImageAttachment],
  );

  const handleRemoveImageAttachment = useCallback(
    (id: string) => {
      updatePendingImageAttachments((current) => {
        const removed = current.find((attachment) => attachment.id === id);
        if (removed) cleanupImageAttachment(removed);
        return current.filter((attachment) => attachment.id !== id);
      });
    },
    [cleanupImageAttachment, updatePendingImageAttachments],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = imageFilesFromClipboardPaste(event.nativeEvent);
      if (files.length === 0) return;
      event.preventDefault();
      const generation = pasteGenerationRef.current;
      void prepareComposerAttachments(files, {
        prepare: createPendingPiImageAttachment,
        isCurrent: () => generation === pasteGenerationRef.current,
        release: cleanupImageAttachments,
        failed: (error) => surfaceAttachmentError(error, "attach pasted image"),
        add: (attachments) =>
          updatePendingImageAttachments((current) => [...current, ...attachments]),
      });
    },
    [cleanupImageAttachments, surfaceAttachmentError, updatePendingImageAttachments],
  );

  useEffect(() => {
    cleanupImageAttachmentRef.current = cleanupImageAttachment;
  }, [cleanupImageAttachment]);

  useEffect(() => {
    let cancelled = false;
    globalThis.queueMicrotask(() => {
      if (!cancelled) updatePendingImageAttachments(() => []);
    });
    return () => {
      cancelled = true;
      pasteGenerationRef.current += 1;
      pendingImageAttachmentsRef.current.forEach((attachment) => {
        cleanupImageAttachmentRef.current(attachment);
      });
      pendingImageAttachmentsRef.current = [];
    };
  }, [sessionId, updatePendingImageAttachments]);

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
        requestSettings: onRequestSettings,
        requestAuth: onAuthCommand,
      });
    },
    [
      compactRequests,
      dispatch,
      onAuthCommand,
      onRename,
      onRequestSettings,
      sessionId,
      setCompactionLabel,
      setIsCompacting,
      surfaceRpcSendFailure,
    ],
  );

  const clearAttachments = useCallback(() => {
    updatePendingImageAttachments(() => []);
  }, [updatePendingImageAttachments]);

  const submitPrompt = useCallback(
    (text: string, attachments: PendingPiImageAttachment[]) => {
      void submitComposerPrompt(
        { sessionId, text, attachments },
        {
          clearAttachments,
          beforeSubmit: onPromptSubmit,
          newRequestId: () => crypto.randomUUID(),
          record: (text, requestId, imageCount) => {
            dispatch(userInputSent({ sessionId, text, ...(imageCount ? { imageCount } : {}) }));
            dispatch(promptSubmitted({ sessionId, requestId }));
          },
          send: piRpcSendInput,
          fail: surfaceRpcSendFailure,
          release: cleanupImageAttachments,
        },
      );
    },
    [
      cleanupImageAttachments,
      clearAttachments,
      dispatch,
      onPromptSubmit,
      sessionId,
      surfaceRpcSendFailure,
    ],
  );

  const handleQuestionnaireAnswers = useCallback(
    (message: string) =>
      sendComposerQuestionnaire(message, { canSend, isRunning, isCompacting }, (text) =>
        submitPrompt(text, pendingImageAttachmentsRef.current),
      ),
    [canSend, isRunning, isCompacting, submitPrompt],
  );

  const queuedAttachmentOwner = useMemo<QueuedAttachmentOwner<PendingPiImageAttachment>>(
    () => ({
      restore: (attachments) =>
        updatePendingImageAttachments((current) => [...current, ...attachments]),
      release: cleanupImageAttachments,
    }),
    [cleanupImageAttachments, updatePendingImageAttachments],
  );

  const queue = useQueuedInput({
    sessionId,
    session,
    dispatch,
    inputText,
    setInputText,
    inputRef,
    attachmentOwner: queuedAttachmentOwner,
  });

  const { queueMessage, cancelQueued } = queue;

  const handleSend = useCallback(
    (forceText?: string, queueMode: QueuedInputMode = "followUp") =>
      sendComposerInput(
        {
          raw: forceText ?? inputText,
          queueMode,
          attachments: pendingImageAttachmentsRef.current,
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
      ),
    [
      canSend,
      clearAttachments,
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
      handleSend(detail.text);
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
        if (pendingImageAttachments.length > 0) {
          cleanupImageAttachments(pendingImageAttachments);
          updatePendingImageAttachments(() => []);
        }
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
      cleanupImageAttachments,
      handleSend,
      inputText,
      isCompacting,
      isRecoveringConnection,
      isRunning,
      pendingImageAttachments,
      sessionId,
      setInputText,
      updatePendingImageAttachments,
    ],
  );

  return {
    handleSend,
    handleQuestionnaireAnswers,
    handleKeyDown,
    handlePaste,
    handleRemoveImageAttachment,
    pendingImageAttachments,
    inputBarState: { pendingImageAttachments, queue },
  };
}
