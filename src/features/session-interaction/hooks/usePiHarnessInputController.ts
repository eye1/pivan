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
  routePiCommand,
  type CompactionRequestTracker,
  type PiCommandAction,
} from "../../../shared/pi";
import { executeSessionCommand, submitSessionPrompt } from "../application/inputCommands";
import {
  piRpcDeleteTempImageAttachment,
  piRpcSendAbort,
  piRpcSendInput,
  piRpcSendRaw,
} from "../../../services/piRpc";
import { formatError } from "../../../lib/format";
import { useQueuedInput, type QueuedAttachmentOwner } from "./useQueuedInput";
import type { QueuedInputMode } from "../state/piOperatorInputState";
import {
  createPendingPiImageAttachment,
  imageFilesFromClipboardPaste,
  piImageAttachmentActivityLabel,
  piImageAttachmentRefs,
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
  const promptHistoryCursorRef = useRef<number | null>(null);
  const draftBeforeHistoryNavigationRef = useRef("");
  const [pendingImageAttachments, setPendingImageAttachments] = useState<
    PendingPiImageAttachment[]
  >([]);
  const pendingImageAttachmentsRef = useRef<PendingPiImageAttachment[]>([]);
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
    promptHistoryCursorRef.current = null;
    draftBeforeHistoryNavigationRef.current = "";
  }, []);

  useEffect(() => {
    resetPromptHistoryNavigation();
  }, [resetPromptHistoryNavigation, sessionId]);

  useEffect(() => {
    pendingImageAttachmentsRef.current = pendingImageAttachments;
  }, [pendingImageAttachments]);

  useEffect(() => {
    const cursor = promptHistoryCursorRef.current;
    if (cursor !== null && cursor >= promptHistoryEntries.length) {
      resetPromptHistoryNavigation();
    }
  }, [promptHistoryEntries.length, resetPromptHistoryNavigation]);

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
      setPendingImageAttachments((current) => {
        const removed = current.find((attachment) => attachment.id === id);
        if (removed) cleanupImageAttachment(removed);
        return current.filter((attachment) => attachment.id !== id);
      });
    },
    [cleanupImageAttachment],
  );

  const handlePaste = useCallback(
    (event: ClipboardEvent<HTMLTextAreaElement>) => {
      const files = imageFilesFromClipboardPaste(event.nativeEvent);
      if (files.length === 0) return;
      event.preventDefault();
      const generation = pasteGenerationRef.current;
      void Promise.allSettled(files.map((file) => createPendingPiImageAttachment(file))).then(
        (results) => {
          const attachments = results.flatMap((result) =>
            result.status === "fulfilled" ? [result.value] : [],
          );
          const failure = results.find((result) => result.status === "rejected");
          if (generation !== pasteGenerationRef.current || failure) {
            cleanupImageAttachments(attachments);
            if (generation === pasteGenerationRef.current && failure?.status === "rejected") {
              surfaceAttachmentError(failure.reason, "attach pasted image");
            }
            return;
          }
          setPendingImageAttachments((current) => [...current, ...attachments]);
        },
      );
    },
    [cleanupImageAttachments, surfaceAttachmentError],
  );

  useEffect(() => {
    cleanupImageAttachmentRef.current = cleanupImageAttachment;
  }, [cleanupImageAttachment]);

  useEffect(() => {
    let cancelled = false;
    globalThis.queueMicrotask(() => {
      if (!cancelled) setPendingImageAttachments([]);
    });
    return () => {
      cancelled = true;
      pasteGenerationRef.current += 1;
      pendingImageAttachmentsRef.current.forEach((attachment) => {
        cleanupImageAttachmentRef.current(attachment);
      });
      pendingImageAttachmentsRef.current = [];
    };
  }, [sessionId]);

  const applyPromptHistoryText = useCallback(
    (text: string) => {
      setInputText(text);
      moveInputCaretToEnd();
    },
    [moveInputCaretToEnd, setInputText],
  );

  const canStartPromptHistoryFromInput = useCallback(
    (event: KeyboardEvent): boolean => {
      if (event.key !== "ArrowUp") return false;
      if (inputText.trim() === "") return true;

      const firstLineBreak = inputText.indexOf("\n");
      if (firstLineBreak === -1) return true;

      const target = event.currentTarget as HTMLTextAreaElement;
      return target.selectionStart <= firstLineBreak;
    },
    [inputText],
  );

  const handlePromptHistoryNavigation = useCallback(
    (event: KeyboardEvent): boolean => {
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return false;
      const entries = promptHistoryEntries;
      if (entries.length === 0) return false;

      const currentCursor = promptHistoryCursorRef.current;
      if (event.key === "ArrowUp") {
        event.preventDefault();
        const nextCursor =
          currentCursor === null ? entries.length - 1 : Math.max(0, currentCursor - 1);
        if (currentCursor === null) draftBeforeHistoryNavigationRef.current = inputText;
        promptHistoryCursorRef.current = nextCursor;
        applyPromptHistoryText(entries[nextCursor]);
        return true;
      }

      if (currentCursor === null) return false;
      event.preventDefault();
      if (currentCursor >= entries.length - 1) {
        promptHistoryCursorRef.current = null;
        const draft = draftBeforeHistoryNavigationRef.current;
        draftBeforeHistoryNavigationRef.current = "";
        applyPromptHistoryText(draft);
        return true;
      }

      const nextCursor = currentCursor + 1;
      promptHistoryCursorRef.current = nextCursor;
      applyPromptHistoryText(entries[nextCursor]);
      return true;
    },
    [applyPromptHistoryText, inputText, promptHistoryEntries],
  );

  const executeAction = useCallback(
    (action: PiCommandAction | null) => {
      executeSessionCommand(action, {
        sendRaw: (json) => piRpcSendRaw(sessionId, json),
        compactionRequested: () => {
          setIsCompacting(true);
          setCompactionLabel("Compacting context...");
          const requestId = crypto.randomUUID();
          compactRequests.requested(requestId);
          return requestId;
        },
        compactionFailed: (error, requestId) => {
          if (!compactRequests.failed(requestId)) return;
          setIsCompacting(false);
          setCompactionLabel(null);
          dispatch(
            sessionDiagnostic({ sessionId, message: formatError(error, "compact context") }),
          );
        },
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

  const submitPrompt = useCallback(
    (text: string, attachments: PendingPiImageAttachment[]) => {
      pendingImageAttachmentsRef.current = [];
      setPendingImageAttachments([]);
      onPromptSubmit?.();
      const hasAttachments = attachments.length > 0;
      const displayText = text || piImageAttachmentActivityLabel(attachments.length);
      const requestId = crypto.randomUUID();
      const sendPromise = submitSessionPrompt(
        {
          sessionId,
          requestId,
          text,
          displayText,
          images: hasAttachments ? piImageAttachmentRefs(attachments) : undefined,
        },
        {
          recordInput: (value) => {
            dispatch(
              userInputSent({
                sessionId,
                text: value,
                ...(text && hasAttachments ? { imageCount: attachments.length } : {}),
              }),
            );
            dispatch(promptSubmitted({ sessionId, requestId }));
          },
          send: piRpcSendInput,
        },
      );
      void Promise.resolve(sendPromise)
        .catch((error: unknown) => surfaceRpcSendFailure(error, "send Pi input"))
        .finally(() => cleanupImageAttachments(attachments));
    },
    [cleanupImageAttachments, dispatch, onPromptSubmit, sessionId, surfaceRpcSendFailure],
  );

  const handleQuestionnaireAnswers = useCallback(
    (message: string) => {
      const text = message.trim();
      if (!text || !canSend || isRunning || isCompacting) return;
      submitPrompt(text, pendingImageAttachmentsRef.current);
    },
    [canSend, isRunning, isCompacting, submitPrompt],
  );

  const queuedAttachmentOwner = useMemo<QueuedAttachmentOwner>(
    () => ({
      restore: (attachments) =>
        setPendingImageAttachments((current) => [...current, ...attachments]),
      release: cleanupImageAttachments,
    }),
    [cleanupImageAttachments],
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

  const rejectSlashCommandWithAttachments = useCallback(
    () =>
      dispatch(
        sessionError({
          sessionId,
          message: "Remove pasted image attachments before running a slash command.",
          quiet: true,
        }),
      ),
    [dispatch, sessionId],
  );

  const handleSend = useCallback(
    (forceText?: string, queueMode: QueuedInputMode = "followUp") => {
      const raw = forceText ?? inputText;
      const text = raw.trim();
      const attachments = pendingImageAttachmentsRef.current;
      const hasAttachments = attachments.length > 0;
      if ((!text && !hasAttachments) || !canSend || isCompacting) return;
      if (isRunning) {
        const route = text ? routePiCommand(text) : null;
        if (route && route.type !== "send-prompt") {
          if (hasAttachments) rejectSlashCommandWithAttachments();
          return;
        }
        if (queueMessage(text, queueMode, attachments)) {
          pendingImageAttachmentsRef.current = [];
          setPendingImageAttachments([]);
          resetPromptHistoryNavigation();
        }
        return;
      }

      const action = text ? routePiCommand(text) : null;
      if (action && action.type !== "send-prompt") {
        if (hasAttachments) {
          rejectSlashCommandWithAttachments();
          return;
        }
        setInputText("");
        resetPromptHistoryNavigation();
        executeAction(action);
        return;
      }

      setInputText("");
      resetPromptHistoryNavigation();
      submitPrompt(text, attachments);
    },
    [
      canSend,
      executeAction,
      inputText,
      isCompacting,
      isRunning,
      queueMessage,
      rejectSlashCommandWithAttachments,
      resetPromptHistoryNavigation,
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
      const isPromptHistoryKey = event.key === "ArrowUp" || event.key === "ArrowDown";
      const shouldPreferHistoryBeforeAutocomplete =
        isPromptHistoryKey &&
        (promptHistoryCursorRef.current !== null ||
          (event.key === "ArrowUp" && inputText.trim() === ""));
      if (shouldPreferHistoryBeforeAutocomplete && handlePromptHistoryNavigation(event)) return;

      if (autocomplete.handleAutocompleteKeyDown(event, handleSend, setInputText)) return;
      const canUseHistoryAfterAutocomplete =
        isPromptHistoryKey &&
        (promptHistoryCursorRef.current !== null || canStartPromptHistoryFromInput(event));
      if (canUseHistoryAfterAutocomplete && handlePromptHistoryNavigation(event)) return;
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
          setPendingImageAttachments([]);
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
      canStartPromptHistoryFromInput,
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
