import { createContext, useContext } from "react";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import type { PiRpcShellContext } from "../../../services/piRpc";
import type {
  PiSessionTabView as PiSessionModelTabView,
  PiSessionLaunchIdentity,
} from "../domain/shellModel";
import type { PiResumeSessionSummary } from "../../../types/piRpc";

export type PiSessionTabView = PiSessionModelTabView;

export interface PiSessionShellContextValue {
  tabs: PiSessionTabView[];
  epicSlugsById?: ReadonlyMap<string, string>;
  canOpenPiSession: boolean;
  openPiSession: (options?: {
    showCockpit?: boolean;
    canLand?: () => boolean;
    backgroundStartLabel?: string;
    overrides?: PiSessionOverrides;
    defaultGroup?: "repairCleanup";
    label?: string;
    sessionName?: string;
    initialPrompt?: string;
    onInitialPromptResult?: (accepted: boolean) => void;
    shellContext?: PiRpcShellContext | null;
    launchIdentity?: PiSessionLaunchIdentity;
    openResumePicker?: boolean;
    resumeSession?: PiResumeSessionSummary;
    restore?: { sendContinue: boolean };
  }) => string | null;
  selectPiSession: (sessionId: string, options?: { showSession?: boolean }) => void;
  setSessionListInteraction: (held: boolean) => void;
  renamePiSession: (sessionId: string, newName: string) => void;
  closePiSession: (sessionId: string) => Promise<void>;
  registerHarnessHost: (node: HTMLDivElement | null) => void;
}

export const PiSessionShellContext = createContext<PiSessionShellContextValue | null>(null);

export const ActivePiSessionContext = createContext<string | null>(null);

export const PiSessionSelectionContext = createContext<
  PiSessionShellContextValue["selectPiSession"] | null
>(null);

export function usePiSessionShell(): PiSessionShellContextValue {
  const value = useContext(PiSessionShellContext);
  if (!value) throw new Error("usePiSessionShell must be used within PiSessionShellProvider");
  return value;
}
