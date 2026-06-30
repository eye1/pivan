import { useMemo, useState, type MutableRefObject } from "react";
import type { AvailableModel, TreeEntry } from "../types/piRpc";
import type { PiRpcEventSetters } from "./usePiRpcEvents";

interface UsePiHarnessRuntimeStateArgs {
  setInputText: (text: string) => void;
  inputRef: MutableRefObject<HTMLTextAreaElement | null>;
}

export function usePiHarnessRuntimeState({ setInputText, inputRef }: UsePiHarnessRuntimeStateArgs) {
  const [availableModels, setAvailableModels] = useState<AvailableModel[]>([]);
  const [currentModel, setCurrentModel] = useState<string | null>(null);
  const [contextPct, setContextPct] = useState<number>(0);
  const [sessionCost, setSessionCost] = useState<number>(0);
  const [turnCount, setTurnCount] = useState<number>(0);
  const [isCompacting, setIsCompacting] = useState(false);
  const [compactionLabel, setCompactionLabel] = useState<string | null>(null);
  const [resumeSessions, setResumeSessions] = useState<
    Array<{ id: string; path: string; label: string; timestamp: string }>
  >([]);
  const [activeSessionPath, setActiveSessionPath] = useState<string | null>(null);
  const [allCommands, setAllCommands] = useState<
    Array<{ name: string; description: string; source: string }>
  >([]);
  const [settingsData, setSettingsData] = useState<Record<string, unknown> | null>(null);
  const [treeEntries, setTreeEntries] = useState<TreeEntry[]>([]);

  const [userClosedModelPicker, setUserClosedModelPicker] = useState(false);
  const [userClosedResumePicker, setUserClosedResumePicker] = useState(false);
  const [userClosedTree, setUserClosedTree] = useState(false);
  const [userClosedSettings, setUserClosedSettings] = useState(false);
  const [userRequestedSettings, setUserRequestedSettings] = useState(false);

  const showModelPicker = availableModels.length > 0 && !userClosedModelPicker;
  const showResumePicker = resumeSessions.length > 0 && !userClosedResumePicker;
  const showTree = treeEntries.length > 0 && !userClosedTree;
  const showSettings = settingsData !== null && userRequestedSettings && !userClosedSettings;
  const currentThinkingLevel =
    typeof settingsData?.thinkingLevel === "string" && settingsData.thinkingLevel.trim()
      ? settingsData.thinkingLevel.trim()
      : null;

  const rpcSetters = useMemo(
    (): PiRpcEventSetters => ({
      setCurrentModel,
      setContextPct,
      setSessionCost,
      setTurnCount,
      setAvailableModels: (models) => {
        setAvailableModels(models);
        setUserClosedModelPicker(false);
      },
      setAllCommands,
      setResumeSessions: (sessions) => {
        setResumeSessions(sessions);
        setUserClosedResumePicker(false);
      },
      setInputText,
      setSettingsData: (data) => {
        setSettingsData(data);
      },
      setTreeEntries: (entries) => {
        setTreeEntries(entries);
        setUserClosedTree(false);
      },
      setIsCompacting,
      setCompactionLabel,
      inputRef,
    }),
    [inputRef, setInputText],
  );

  return {
    availableModels,
    currentModel,
    contextPct,
    sessionCost,
    turnCount,
    isCompacting,
    setIsCompacting,
    compactionLabel,
    setCompactionLabel,
    resumeSessions,
    setResumeSessions,
    activeSessionPath,
    setActiveSessionPath,
    allCommands,
    settingsData,
    setSettingsData,
    treeEntries,
    setTreeEntries,
    userClosedModelPicker,
    setUserClosedModelPicker,
    userClosedResumePicker,
    setUserClosedResumePicker,
    userClosedTree,
    setUserClosedTree,
    userClosedSettings,
    setUserClosedSettings,
    userRequestedSettings,
    setUserRequestedSettings,
    showModelPicker,
    showResumePicker,
    showTree,
    showSettings,
    currentThinkingLevel,
    rpcSetters,
  };
}
