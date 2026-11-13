import { useCallback } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import { selectPiRpcActivityLogForSession } from "../../session-interaction/state/piRpcSelectors";
import type { PiSessionShellContextValue } from "../../session-launch/hooks/usePiSessionShell";
import { selectCockpitTaskPath } from "../state/cockpitSelectors";
import {
  buildCockpitWidgetAnalysisPrompt,
  WIDGET_ANALYSES,
  type CockpitAnalysisWidget,
} from "../model/cockpitWidgetAnalysisPrompt";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";

export interface CockpitWidgetAnalysisAction {
  visible: boolean;
  disabledReason: string | null;
  onAnalyze: (widget: CockpitAnalysisWidget) => Promise<void> | void;
}

export function useCockpitWidgetAnalysisAction({
  canOpenPiSession,
  openPiSession,
}: Pick<
  PiSessionShellContextValue,
  "canOpenPiSession" | "openPiSession"
>): CockpitWidgetAnalysisAction {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const workspaceRoot = useAppSelector((s) => s.workspace.summary?.root ?? null);
  const sourceSessionId = useAppSelector(selectLivePiRpcSessionId);
  const cockpitId = useAppSelector(selectLiveCockpitSessionId);
  const taskPath = useAppSelector(selectCockpitTaskPath);
  const rawSessionPath = useAppSelector((s) =>
    sourceSessionId ? (s.piRpc.sessions[sourceSessionId]?.activeSessionPath ?? null) : null,
  );
  const registered = useAppSelector(
    (s) =>
      cockpitId !== null &&
      s.harness.piRpcSessionIds.includes(cockpitId) &&
      Boolean(sourceSessionId && s.piRpc.sessions[sourceSessionId]),
  );
  const disabledReason =
    !canOpenPiSession || !workspaceRoot
      ? "Load a workspace before opening an analysis session."
      : !registered
        ? "Select an available source session."
        : null;
  const onAnalyze = useCallback(
    async (widget: CockpitAnalysisWidget) => {
      let template;
      try {
        template = await readWorkspacePromptTemplate("cockpit-widget-analysis");
      } catch {
        dispatch(workspaceErrorSet("Unable to load the widget analysis prompt."));
        return;
      }
      const current = store.getState();
      const currentRawPath = sourceSessionId
        ? (current.piRpc.sessions[sourceSessionId]?.activeSessionPath ?? null)
        : null;
      if (
        disabledReason ||
        !workspaceRoot ||
        !sourceSessionId ||
        cockpitId === null ||
        current.workspace.summary?.root !== workspaceRoot ||
        selectLiveCockpitSessionId(current) !== cockpitId ||
        selectLivePiRpcSessionId(current) !== sourceSessionId ||
        !current.harness.piRpcSessionIds.includes(cockpitId) ||
        !current.piRpc.sessions[sourceSessionId] ||
        selectCockpitTaskPath(current) !== taskPath ||
        currentRawPath !== rawSessionPath
      ) {
        dispatch(
          workspaceErrorSet(
            "The source session context changed or is unavailable. Select the current widget and try again.",
          ),
        );
        return;
      }
      // Identity is retained, activity is sampled coherently now: normal live appends remain usable.
      const model = buildCockpitWidgetAnalysisPrompt(template, {
        widget,
        activityLog: selectPiRpcActivityLogForSession(current, sourceSessionId),
        workspaceRoot,
        sourceSessionId,
        taskPath,
        rawSessionPath,
        capturedAt: Date.now(),
      });
      if (!model.hasEvidence) {
        dispatch(workspaceErrorSet("No eligible evidence remains in this widget."));
        return;
      }
      try {
        const id = openPiSession({
          showCockpit: true,
          label: `Analyze ${WIDGET_ANALYSES[widget].label.toLowerCase()}`,
          sessionName: `Analyze ${WIDGET_ANALYSES[widget].label.toLowerCase()}`,
          initialPrompt: model.prompt,
          shellContext: null,
        });
        if (!id) dispatch(workspaceErrorSet("Unable to start a widget analysis AI session."));
      } catch {
        dispatch(workspaceErrorSet("Unable to start a widget analysis AI session."));
      }
    },
    [
      cockpitId,
      disabledReason,
      dispatch,
      openPiSession,
      rawSessionPath,
      sourceSessionId,
      store,
      taskPath,
      workspaceRoot,
    ],
  );
  return { visible: Boolean(sourceSessionId), disabledReason, onAnalyze };
}
