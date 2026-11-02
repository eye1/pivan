import type { MutableRefObject } from "react";
import type { PiSessionUsage } from "../../../shared/piSessionStatus";
import type { AvailableModel, TreeEntry } from "../../../types/piRpc";
import type { CommandEntry, SessionPresentation } from "../application/index";
export interface PiRpcEventSetters {
  /** Data-only setters (no UI visibility mutations — A14 compliant) */
  setCurrentModel: (model: string | null, contextWindow: number | null) => void;
  setCurrentThinkingLevel: (level: string | null) => void;
  setContextPct: (pct: number) => void;
  setSessionCost: (cost: number) => void;
  setSessionUsage: (usage: PiSessionUsage | null, sessionPath?: string | null) => void;
  setSessionCompactionCount: (count: number | null, sessionPath?: string | null) => void;
  setSessionUserMessageCount: (count: number | null, sessionPath?: string | null) => void;
  setTurnCount: (count: number) => void;
  setAvailableModels: (models: AvailableModel[]) => void;
  refreshThinkingCapabilities?: (model: string | null) => void;
  setAllCommands: (cmds: Array<{ name: string; description: string; source: string }>) => void;
  setResumeSessions: (
    sessions: Array<{ id: string; path: string; label: string; timestamp: string }>,
  ) => void;
  setInputText: (text: string) => void;
  setSettingsData: (
    data:
      | Record<string, unknown>
      | ((prev: Record<string, unknown> | null) => Record<string, unknown> | null),
  ) => void;
  setTreeEntries: (entries: TreeEntry[]) => void;
  setIsCompacting: (compacting: boolean) => void;
  setCompactionLabel: (label: string | null) => void;
  setConfirmedSessionName: (name: string | null) => void;
  prepareSessionNameChange: () => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
}

export function createSessionPresentation(
  setters: PiRpcEventSetters,
  setRpcCommands: (commands: CommandEntry[]) => void,
  setWorkspaceCommands: (commands: CommandEntry[]) => void,
) {
  return (fact: SessionPresentation): void => {
    switch (fact.kind) {
      case "currentModel":
        setters.setCurrentModel(fact.value, fact.contextWindow);
        return;
      case "currentThinkingLevel":
        setters.setCurrentThinkingLevel(fact.value);
        return;
      case "contextPct":
        setters.setContextPct(fact.value);
        return;
      case "sessionCost":
        setters.setSessionCost(fact.value);
        return;
      case "sessionUsage":
        setters.setSessionUsage(fact.value, fact.sessionPath);
        return;
      case "sessionCompactionCount":
        setters.setSessionCompactionCount(fact.value, fact.sessionPath);
        return;
      case "sessionUserMessageCount":
        setters.setSessionUserMessageCount(fact.value, fact.sessionPath);
        return;
      case "turnCount":
        setters.setTurnCount(fact.value);
        return;
      case "availableModels":
        setters.setAvailableModels(fact.value);
        return;
      case "resumeSessions":
        setters.setResumeSessions(fact.value);
        return;
      case "inputText":
        setters.setInputText(fact.value);
        return;
      case "treeEntries":
        setters.setTreeEntries(fact.value);
        return;
      case "isCompacting":
        setters.setIsCompacting(fact.value);
        return;
      case "compactionLabel":
        setters.setCompactionLabel(fact.value);
        return;
      case "confirmedSessionName":
        setters.setConfirmedSessionName(fact.value);
        return;
      case "settings":
        setters.setSettingsData(fact.value);
        return;
      case "rpcCommands":
        setRpcCommands(fact.value);
        return;
      case "workspaceCommands":
        setWorkspaceCommands(fact.value);
        return;
      case "settingChanged":
        setters.setSettingsData((prev) => (prev ? { ...prev, [fact.key]: fact.value } : null));
        return;
      case "thinkingCapabilitiesRequested":
        setters.refreshThinkingCapabilities?.(fact.value);
        return;
      case "sessionNameChanging":
        setters.prepareSessionNameChange();
        return;
      case "focusInput":
        setters.inputRef.current?.focus();
        return;
    }
  };
}
