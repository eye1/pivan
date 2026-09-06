import { useCallback, useMemo } from "react";
import { deriveAiSessionContext } from "../lib/aiSessionContext";
import { buildCockpitOptimizationSessionPrompt } from "../lib/cockpitOptimizationSessionPrompt";
import { buildTaskPiRpcShellContext } from "../lib/piRpcShellContext";
import { resolveActiveCockpitTab } from "../lib/taskCockpitShell";
import { findTaskForPath } from "../parsers";
import { selectCockpitTaskPath, selectCockpitTechSpec } from "../store/selectors/cockpitSelectors";
import { selectLivePiRpcSessionId } from "../store/selectors/harnessSelectors";
import {
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
} from "../store/selectors/piRpcSelectors";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import type { RootState } from "../store/store";
import type { PiSessionShellContextValue } from "./usePiSessionShell";

const COCKPIT_OPTIMIZATION_ACTION_LABEL = "Analyze Cockpit General optimization opportunities";

const COCKPIT_OPTIMIZATION_ACTION_TITLE =
  "Open a dedicated Pi session to analyze bounded Cockpit General evidence.";

type CockpitOptimizationToolbarAction = {
  visible: boolean;
  disabled: boolean;
  title: string;
  ariaLabel: string;
  onAnalyze: () => void;
};

export function useCockpitOptimizationToolbarAction({
  canOpenPiSession,
  isLiveCockpitSurfaceVisible,
  openPiSession,
}: {
  canOpenPiSession: boolean;
  isLiveCockpitSurfaceVisible: boolean;
  openPiSession: PiSessionShellContextValue["openPiSession"];
}): CockpitOptimizationToolbarAction {
  const dispatch = useAppDispatch();
  const cockpitTaskPath = useAppSelector(selectCockpitTaskPath);
  const cockpitTechSpec = useAppSelector(selectCockpitTechSpec);
  const workspace = useAppSelector((s: RootState) => s.workspace.summary);
  const activeCockpitRailPanel = useAppSelector((s: RootState) => s.uiPrefs.activeCockpitRailPanel);
  const livePiRpcSessionId = useAppSelector(selectLivePiRpcSessionId);
  const piRpcActivityLog = useAppSelector((s: RootState) =>
    selectPiRpcActivityLogForSession(s, livePiRpcSessionId),
  );
  const piSessionStatusSnapshot = useAppSelector((s: RootState) =>
    selectPiSessionStatusSnapshotForSession(s, livePiRpcSessionId),
  );
  const livePiRpcSessionPath = useAppSelector((s: RootState) =>
    livePiRpcSessionId ? (s.piRpc.sessions[livePiRpcSessionId]?.activeSessionPath ?? null) : null,
  );

  const hasReadableTechSpec = cockpitTechSpec.content !== null;
  const activeCockpitTab = resolveActiveCockpitTab(activeCockpitRailPanel, hasReadableTechSpec);
  const visible =
    isLiveCockpitSurfaceVisible && activeCockpitTab === "general" && Boolean(livePiRpcSessionId);
  const workspaceRoot = workspace?.root ?? null;
  const task = useMemo(
    () =>
      cockpitTaskPath && workspace
        ? (findTaskForPath(workspace, cockpitTaskPath)?.task ?? null)
        : null,
    [cockpitTaskPath, workspace],
  );
  const aiSessionContext = useMemo(
    () => deriveAiSessionContext(piRpcActivityLog),
    [piRpcActivityLog],
  );
  const optimizationPromptModel = useMemo(
    () =>
      buildCockpitOptimizationSessionPrompt({
        activityLog: piRpcActivityLog,
        aiSessionContext,
        statusSnapshot: piSessionStatusSnapshot,
        workspaceRoot,
        taskPath: cockpitTaskPath,
        rawSessionPath: livePiRpcSessionPath,
      }),
    [
      aiSessionContext,
      cockpitTaskPath,
      livePiRpcSessionPath,
      piRpcActivityLog,
      piSessionStatusSnapshot,
      workspaceRoot,
    ],
  );
  const disabledReason = !livePiRpcSessionId
    ? "No live Pi session is selected."
    : !canOpenPiSession
      ? "Pi sessions cannot be opened until a workspace is loaded."
      : !optimizationPromptModel.hasUsefulEvidence
        ? "No useful Cockpit General evidence is available yet."
        : null;
  const disabled = disabledReason !== null;

  const onAnalyze = useCallback(() => {
    if (!visible || disabled) return;
    const sessionId = openPiSession({
      showCockpit: true,
      label: "Optimize from Cockpit General",
      sessionName: "Optimize from Cockpit General",
      initialPrompt: optimizationPromptModel.prompt,
      shellContext: task ? buildTaskPiRpcShellContext(task) : null,
    });
    if (!sessionId) {
      dispatch(workspaceErrorSet("Unable to start an optimization analysis Pi session."));
    }
  }, [disabled, dispatch, openPiSession, optimizationPromptModel.prompt, task, visible]);

  return {
    visible,
    disabled,
    title: disabledReason ?? COCKPIT_OPTIMIZATION_ACTION_TITLE,
    ariaLabel: COCKPIT_OPTIMIZATION_ACTION_LABEL,
    onAnalyze,
  };
}
