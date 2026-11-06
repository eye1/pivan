import type { MutableRefObject } from "react";
import type { CompactionRequestTracker } from "../../../shared/pi";
import { observeJob } from "../../../lib/schedulerObservations";
import type { AppDispatch } from "../../../store/store";
import type { CommandEntry, SessionClock, SessionEventContext } from "../application/index";
import { createSessionEffects } from "./effectsAdapter";
import { createSessionFacts } from "./factsAdapter";
import { createSessionPresentation, type PiRpcEventSetters } from "./presentationAdapter";

const browserClock: SessionClock = {
  now: () => Date.now(),
  timeout: (callback, delay) => setTimeout(callback, delay),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  interval: (callback, delay) => setInterval(callback, delay),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
  cancelFrame: (handle) => window.cancelAnimationFrame(handle as number),
};

export function createSessionEventContext(options: {
  sessionId: string;
  cockpitSessionId: number | null;
  workspaceRoot?: string | null;
  pendingPromptPreviewRef: MutableRefObject<string | null>;
  compactionRequests?: CompactionRequestTracker;
  dispatch: AppDispatch;
  setters: PiRpcEventSetters;
  setRpcCommands: (commands: CommandEntry[]) => void;
  setWorkspaceCommands: (commands: CommandEntry[]) => void;
}): SessionEventContext {
  const {
    sessionId,
    cockpitSessionId,
    workspaceRoot,
    pendingPromptPreviewRef,
    dispatch,
    setters,
    setRpcCommands,
    setWorkspaceCommands,
  } = options;
  return {
    observations: {
      liveness: observeJob("session-liveness", workspaceRoot ?? null, sessionId),
    },
    sessionId,
    cockpitSessionId,
    compactionRequests: options.compactionRequests,
    takePromptPreview: () => {
      const preview = pendingPromptPreviewRef.current;
      pendingPromptPreviewRef.current = null;
      return preview;
    },
    facts: createSessionFacts(dispatch),
    effects: createSessionEffects(dispatch, workspaceRoot),
    present: createSessionPresentation(setters, setRpcCommands, setWorkspaceCommands),
    clock: {
      ...browserClock,
      ...(typeof window.requestAnimationFrame === "function"
        ? { frame: (callback: () => void) => window.requestAnimationFrame(callback) }
        : {}),
    },
  };
}
