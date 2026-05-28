import { useCallback, useEffect, useRef, useState } from "react";
import { injectText } from "./dictationTextInjection";
import { startDictation, stopDictation } from "../services/dictation";
import {
  onDictationResult,
  onDictationError,
  onToggleDictation,
} from "../services/dictationEvents";

export type DictationState =
  | { kind: "idle" }
  | { kind: "listening" }
  | { kind: "error"; message: string };

export function useDictation() {
  const [state, setState] = useState<DictationState>({ kind: "idle" });
  const runningRef = useRef(false);

  useEffect(() => {
    const unlistenResult = onDictationResult((payload) => {
      const { text } = payload;
      if (text && text.trim()) {
        injectText(text);
      }
    });

    const unlistenError = onDictationError((message) => {
      setState({ kind: "error", message });
      runningRef.current = false;
    });

    return () => {
      void unlistenResult.then((u) => u());
      void unlistenError.then((u) => u());
    };
  }, []);

  const handleStart = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setState({ kind: "listening" });
    try {
      await startDictation();
    } catch (err) {
      runningRef.current = false;
      const msg = err instanceof Error ? err.message : String(err);
      setState({ kind: "error", message: msg });
    }
  }, []);

  const handleStop = useCallback(async () => {
    if (!runningRef.current) return;
    runningRef.current = false;
    setState({ kind: "idle" });
    try {
      await stopDictation();
    } catch {
      // ignore
    }
  }, []);

  const toggleDictation = useCallback(() => {
    if (runningRef.current) {
      void handleStop();
    } else {
      if (state.kind === "error") setState({ kind: "idle" });
      void handleStart();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningRef.current, state.kind, handleStart, handleStop]);

  useEffect(() => {
    const unlistenPromise = onToggleDictation(() => {
      toggleDictation();
    });
    return () => {
      void unlistenPromise.then((unlisten) => unlisten());
    };
  }, [toggleDictation]);

  return {
    dictationAvailable: true,
    dictationState: state,
    isListening: state.kind === "listening",
    startDictation: handleStart,
    stopDictation: handleStop,
    toggleDictation,
  };
}
