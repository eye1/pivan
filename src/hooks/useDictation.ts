import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { injectText } from "../lib/dictationService";

export type DictationState =
  | { kind: "idle" }
  | { kind: "listening" }
  | { kind: "error"; message: string };

export function useDictation() {
  const [state, setState] = useState<DictationState>({ kind: "idle" });
  const runningRef = useRef(false);

  useEffect(() => {
    const unlistenResult = listen<{ text: string; isFinal: boolean }>(
      "dictation-result",
      (event) => {
        const { text } = event.payload;
        if (text && text.trim()) {
          injectText(text);
        }
      },
    );

    const unlistenError = listen<string>("dictation-error", (event) => {
      setState({ kind: "error", message: event.payload });
      runningRef.current = false;
    });

    return () => {
      void unlistenResult.then((u) => u());
      void unlistenError.then((u) => u());
    };
  }, []);

  const startDictation = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setState({ kind: "listening" });
    try {
      await invoke("start_dictation");
    } catch (err) {
      runningRef.current = false;
      const msg = err instanceof Error ? err.message : String(err);
      setState({ kind: "error", message: msg });
    }
  }, []);

  const stopDictation = useCallback(async () => {
    if (!runningRef.current) return;
    runningRef.current = false;
    setState({ kind: "idle" });
    try {
      await invoke("stop_dictation");
    } catch {
      // ignore
    }
  }, []);

  const toggleDictation = useCallback(() => {
    if (runningRef.current) {
      void stopDictation();
    } else {
      if (state.kind === "error") setState({ kind: "idle" });
      void startDictation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runningRef.current, state.kind, startDictation, stopDictation]);

  useEffect(() => {
    const unlistenPromise = listen("toggle-dictation", () => {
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
    startDictation,
    stopDictation,
    toggleDictation,
  };
}
