import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type MutableRefObject,
} from "react";
import { routePiCommand, type PiCommandAction } from "../lib/pi";
import {
  piRpcDeleteTempImageAttachment,
  piRpcSendAbort,
  piRpcSendInput,
  piRpcSendRaw,
} from "../services/piRpc";
import { formatError } from "../lib/format";
import {
  createPendingPiImageAttachment,
  imageFilesFromClipboardPaste,
  piImageAttachmentActivityLabel,
  piImageAttachmentRefs,
  type PendingPiImageAttachment,
} from "../lib/piImageAttachments";
import type { AppDispatch } from "../store/store";
import { sessionError, turnAborted, turnRunning, userInputSent } from "../store/slices/piRpcSlice";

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
  pendingCockpitPromptRef: MutableRefObject<string | null>;
  isRunning: boolean;
  isCompacting: boolean;
  setIsCompacting: (compacting: boolean) => void;
  setCompactionLabel: (label: string | null) => void;
  dispatch: AppDispatch;
  autocomplete: AutocompleteController;
  promptHistoryEntries: readonly string[];
  onRename?: (name: string) => void | Promise<void>;
  onRequestSettings: () => void;
  onAuthCommand?: (command: { mode: "login" | "logout"; providerRef?: string }) => void;
}

export function usePiHarnessInputController({
  sessionId,
  inputText,
  setInputText,
  inputRef,
  pendingCockpitPromptRef,
  isRunning,
  isCompacting,
  setIsCompacting,
  setCompactionLabel,
  dispatch,
  autocomplete,
  promptHistoryEntries,
  onRename,
  onRequestSettings,
  onAuthCommand,
}: UsePiHarnessInputControllerArgs) {
  const promptHistoryCursorRef = useRef<number | null>(null);
  const draftBeforeHistoryNavigationRef = useRef("");
  const [pendingImageAttachments, setPendingImageAttachments] = useState<
    PendingPiImageAttachment[]
  >([]);
  const pendingImageAttachmentsRef = useRef<PendingPiImageAttachment[]>([]);
  const cleanupImageAttachmentRef = useRef<(attachment: PendingPiImageAttachment) => void>(
    () => {},
  );

  const moveInputCaretToEnd = useCallback(() => {
    window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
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
      pendingCockpitPromptRef.current = null;
      setIsCompacting(false);
      setCompactionLabel(null);
      dispatch(sessionError({ sessionId, message: formatError(error, action) }));
    },
    [dispatch, pendingCockpitPromptRef, sessionId, setCompactionLabel, setIsCompacting],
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
      void Promise.all(files.map((file) => createPendingPiImageAttachment(file)))
        .then((attachments) => {
          setPendingImageAttachments((current) => [...current, ...attachments]);
        })
        .catch((error: unknown) => {
          surfaceAttachmentError(error, "attach pasted image");
        });
    },
    [surfaceAttachmentError],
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
      if (!action) return;
      switch (action.type) {
        case "rpc":
          if (action.startCompacting) {
            setIsCompacting(true);
            setCompactionLabel("Compacting context...");
          }
          if (action.lockInput) dispatch(turnRunning(sessionId));
          void Promise.resolve(piRpcSendRaw(sessionId, action.json)).catch((error: unknown) => {
            surfaceRpcSendFailure(error, "send Pi RPC command");
          });
          break;
        case "rpc+dispatch":
          dispatch(userInputSent({ sessionId, text: action.dispatchText }));
          void Promise.resolve(piRpcSendRaw(sessionId, action.json)).catch((error: unknown) => {
            surfaceRpcSendFailure(error, "send Pi RPC command");
          });
          break;
        case "error":
          dispatch(sessionError({ sessionId, message: action.message, quiet: true }));
          break;
        case "rename":
          if (!onRename) {
            dispatch(
              sessionError({
                sessionId,
                message: "Rename is not available for this AI session.",
                quiet: true,
              }),
            );
            break;
          }
          void Promise.resolve(onRename(action.name)).catch((error: unknown) => {
            dispatch(
              sessionError({
                sessionId,
                message: formatError(error, "rename AI session"),
                quiet: false,
              }),
            );
          });
          break;
        case "show-settings":
          onRequestSettings();
          void Promise.resolve(
            piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" })),
          ).catch((error: unknown) => {
            surfaceRpcSendFailure(error, "load Pi settings");
          });
          break;
        case "auth-login":
          onAuthCommand?.({ mode: "login", providerRef: action.providerRef });
          break;
        case "auth-logout":
          onAuthCommand?.({ mode: "logout" });
          break;
        case "send-prompt":
          break;
        case "ignore":
          break;
      }
    },
    [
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

  const handleSend = useCallback(
    (forceText?: string) => {
      const raw = forceText ?? inputText;
      const text = raw.trim();
      const attachments = pendingImageAttachments;
      const hasAttachments = attachments.length > 0;
      if ((!text && !hasAttachments) || isRunning || isCompacting) return;

      const action = text ? routePiCommand(text) : null;
      if (action && action.type !== "send-prompt") {
        if (hasAttachments) {
          dispatch(
            sessionError({
              sessionId,
              message: "Remove pasted image attachments before running a slash command.",
              quiet: true,
            }),
          );
          return;
        }
        setInputText("");
        resetPromptHistoryNavigation();
        executeAction(action);
        return;
      }

      setInputText("");
      resetPromptHistoryNavigation();
      setPendingImageAttachments([]);

      const displayText = text || piImageAttachmentActivityLabel(attachments.length);
      pendingCockpitPromptRef.current = displayText;
      dispatch(userInputSent({ sessionId, text: displayText }));
      dispatch(turnRunning(sessionId));
      const sendPromise = hasAttachments
        ? piRpcSendInput(sessionId, text, piImageAttachmentRefs(attachments), true)
        : piRpcSendInput(sessionId, text, undefined, true);
      void Promise.resolve(sendPromise)
        .catch((error: unknown) => {
          surfaceRpcSendFailure(error, "send Pi input");
        })
        .finally(() => {
          cleanupImageAttachments(attachments);
        });
    },
    [
      cleanupImageAttachments,
      dispatch,
      executeAction,
      inputText,
      isCompacting,
      isRunning,
      pendingCockpitPromptRef,
      pendingImageAttachments,
      resetPromptHistoryNavigation,
      sessionId,
      setInputText,
      surfaceRpcSendFailure,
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
        if (isRunning || isCompacting) {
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
        if (isRunning) {
          void piRpcSendAbort(sessionId);
          dispatch(turnAborted(sessionId));
        }
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        handleSend();
      }
    },
    [
      autocomplete,
      canStartPromptHistoryFromInput,
      dispatch,
      handlePromptHistoryNavigation,
      cleanupImageAttachments,
      handleSend,
      inputText,
      isCompacting,
      isRunning,
      pendingImageAttachments,
      sessionId,
      setInputText,
    ],
  );

  return {
    handleSend,
    handleKeyDown,
    handlePaste,
    handleRemoveImageAttachment,
    pendingImageAttachments,
  };
}
