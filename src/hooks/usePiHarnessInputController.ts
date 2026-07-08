import { useCallback, useEffect, useRef, type KeyboardEvent, type MutableRefObject } from "react";
import { routePiCommand, type PiCommandAction } from "../lib/pi";
import { piRpcSendAbort, piRpcSendInput, piRpcSendRaw } from "../services/piRpc";
import { formatError } from "../lib/format";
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
  onRename?: (name: string) => void | Promise<void>;
  onRequestSettings: () => void;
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
  onRename,
  onRequestSettings,
}: UsePiHarnessInputControllerArgs) {
  const lastSentInputRef = useRef<string | null>(null);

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
          void piRpcSendRaw(sessionId, action.json);
          break;
        case "rpc+dispatch":
          dispatch(userInputSent({ sessionId, text: action.dispatchText }));
          void piRpcSendRaw(sessionId, action.json);
          break;
        case "error":
          dispatch(sessionError({ sessionId, message: action.message, quiet: true }));
          break;
        case "rename":
          if (!onRename) {
            dispatch(
              sessionError({
                sessionId,
                message: "Rename is not available for this Pi session.",
                quiet: true,
              }),
            );
            break;
          }
          void Promise.resolve(onRename(action.name)).catch((error: unknown) => {
            dispatch(
              sessionError({
                sessionId,
                message: formatError(error, "rename Pi session"),
                quiet: false,
              }),
            );
          });
          break;
        case "show-settings":
          onRequestSettings();
          void piRpcSendRaw(sessionId, JSON.stringify({ type: "get_settings" }));
          break;
        case "send-prompt":
          break;
        case "ignore":
          break;
      }
    },
    [dispatch, onRename, onRequestSettings, sessionId, setCompactionLabel, setIsCompacting],
  );

  const handleSend = useCallback(
    (forceText?: string) => {
      const raw = forceText ?? inputText;
      if (!raw.trim() || isRunning || isCompacting) return;

      const text = raw.trim();
      setInputText("");
      lastSentInputRef.current = text;

      const action = routePiCommand(text);
      if (action && action.type !== "send-prompt") {
        executeAction(action);
        return;
      }

      pendingCockpitPromptRef.current = text;
      dispatch(userInputSent({ sessionId, text }));
      dispatch(turnRunning(sessionId));
      void piRpcSendInput(sessionId, text);
    },
    [
      dispatch,
      executeAction,
      inputText,
      isCompacting,
      isRunning,
      pendingCockpitPromptRef,
      sessionId,
      setInputText,
    ],
  );

  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<{ sessionId?: string; text?: string }>).detail;
      if (detail?.sessionId !== sessionId || !detail.text) return;
      handleSend(detail.text);
    };
    window.addEventListener("repohub-dev-bridge-send-pi-input", listener);
    return () => window.removeEventListener("repohub-dev-bridge-send-pi-input", listener);
  }, [handleSend, sessionId]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (autocomplete.handleAutocompleteKeyDown(event, handleSend, setInputText)) return;

      if (event.key === "ArrowUp" && inputText.trim() === "" && lastSentInputRef.current) {
        event.preventDefault();
        setInputText(lastSentInputRef.current);
        window.requestAnimationFrame(() => {
          const input = inputRef.current;
          if (!input) return;
          input.selectionStart = input.value.length;
          input.selectionEnd = input.value.length;
        });
        return;
      }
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
      dispatch,
      handleSend,
      inputRef,
      inputText,
      isCompacting,
      isRunning,
      sessionId,
      setInputText,
    ],
  );

  return { handleSend, handleKeyDown };
}
