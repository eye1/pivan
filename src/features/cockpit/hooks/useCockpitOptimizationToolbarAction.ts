import { useCallback, useMemo } from "react";
import { deriveAiSessionContext } from "../../../shared/aiSessionContext";
import { buildCockpitOptimizationSessionPrompt } from "../model/cockpitOptimizationSessionPrompt";
import { buildTaskPiRpcShellContext } from "../../../lib/piRpcShellContext";
import { resolveActiveCockpitTab } from "../domain/taskCockpitShell";
import { findTaskForPath } from "../../workspace/model/project-tree";
import {
  selectCockpitFriction,
  selectCockpitTaskPath,
  selectCockpitTechSpec,
} from "../state/cockpitSelectors";
import { selectLivePiRpcSessionId } from "../../../store/selectors/harnessSelectors";
import {
  selectPiRpcActivityLogForSession,
  selectPiSessionStatusSnapshotForSession,
} from "../../session-interaction/state/piRpcSelectors";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import type { RootState } from "../../../store/store";
import type { PiSessionShellContextValue } from "../../session-launch/hooks/usePiSessionShell";

const COCKPIT_OPTIMIZATION_ACTION_LABEL = "Analyze Cockpit optimization opportunities";

const COCKPIT_OPTIMIZATION_ACTION_TITLE =
  "Open a dedicated AI session to analyze bounded General and recorded Friction evidence.";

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
  const cockpitFriction = useAppSelector(selectCockpitFriction);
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
  const activeCockpitTab = resolveActiveCockpitTab(
    activeCockpitRailPanel,
    hasReadableTechSpec,
    Boolean(cockpitTaskPath),
  );
  const visible =
    isLiveCockpitSurfaceVisible &&
    (activeCockpitTab === "general" || activeCockpitTab === "friction") &&
    Boolean(livePiRpcSessionId);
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
        friction: cockpitFriction,
      }),
    [
      aiSessionContext,
      cockpitFriction,
      cockpitTaskPath,
      livePiRpcSessionPath,
      piRpcActivityLog,
      piSessionStatusSnapshot,
      workspaceRoot,
    ],
  );
  const disabledReason = !livePiRpcSessionId
    ? "No live AI session is selected."
    : !canOpenPiSession
      ? "AI sessions cannot be opened until a workspace is loaded."
      : !optimizationPromptModel.hasUsefulEvidence
        ? "No useful General or recorded Friction evidence is available yet."
        : null;
  const disabled = disabledReason !== null;

  const onAnalyze = useCallback(() => {
    if (!visible || disabled) return;
    const sessionId = openPiSession({
      showCockpit: true,
      label: "Optimize from Cockpit",
      sessionName: "Optimize from Cockpit",
      initialPrompt: optimizationPromptModel.prompt,
      shellContext: task ? buildTaskPiRpcShellContext(task) : null,
    });
    if (!sessionId) {
      dispatch(workspaceErrorSet("Unable to start an optimization analysis AI session."));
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
