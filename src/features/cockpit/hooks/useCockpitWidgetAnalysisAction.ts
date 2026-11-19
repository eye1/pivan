import { useCallback, useEffect, useRef, useState } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import {
  selectLiveCockpitSessionId,
  selectLivePiRpcSessionId,
} from "../../../store/selectors/harnessSelectors";
import { selectPiRpcActivityLogForSession } from "../../session-interaction/state/piRpcSelectors";
import type { PiSessionShellContextValue } from "../../session-launch/hooks/usePiSessionShell";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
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
  confirmation: {
    requestId: number;
    title: string;
    onCancel: () => void;
    onStart: (overrides?: PiSessionOverrides) => Promise<void>;
  } | null;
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
  // Only origin identity lives across the dialog; never retain an activity snapshot.
  const [pending, setPending] = useState<{
    widget: CockpitAnalysisWidget;
    generation: number;
    workspaceRoot: string;
    sourceSessionId: string;
    cockpitId: number;
    taskPath: string | null;
    rawSessionPath: string | null;
  } | null>(null);
  const generation = useRef(0);
  const submitting = useRef(false);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  const onAnalyze = useCallback(
    (widget: CockpitAnalysisWidget) => {
      const current = store.getState();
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
        (current.piRpc.sessions[sourceSessionId]?.activeSessionPath ?? null) !== rawSessionPath
      ) {
        dispatch(
          workspaceErrorSet(
            "The source session context changed or is unavailable. Select the current widget and try again.",
          ),
        );
        return;
      }
      if (submitting.current) return;
      generation.current += 1;
      setPending({
        widget,
        generation: generation.current,
        workspaceRoot,
        sourceSessionId,
        cockpitId,
        taskPath,
        rawSessionPath,
      });
    },
    [
      cockpitId,
      disabledReason,
      dispatch,
      rawSessionPath,
      sourceSessionId,
      store,
      taskPath,
      workspaceRoot,
    ],
  );
  const onCancel = () => {
    generation.current += 1;
    setPending(null);
  };
  const onStart = async (overrides?: PiSessionOverrides) => {
    if (!pending || submitting.current || pending.generation !== generation.current) return;
    submitting.current = true;
    const token = generation.current;
    const currentSource = () => {
      const current = store.getState();
      if (
        !canOpenPiSession ||
        current.workspace.summary?.root !== pending.workspaceRoot ||
        selectLiveCockpitSessionId(current) !== pending.cockpitId ||
        selectLivePiRpcSessionId(current) !== pending.sourceSessionId ||
        !current.harness.piRpcSessionIds.includes(pending.cockpitId) ||
        !current.piRpc.sessions[pending.sourceSessionId] ||
        selectCockpitTaskPath(current) !== pending.taskPath ||
        (current.piRpc.sessions[pending.sourceSessionId]?.activeSessionPath ?? null) !==
          pending.rawSessionPath
      )
        throw new Error(
          "The source session context changed or is unavailable. Cancel and select the current widget again.",
        );
      return current;
    };
    try {
      currentSource();
      const template = await readWorkspacePromptTemplate("cockpit-widget-analysis").catch(() => {
        throw new Error("Unable to load the widget analysis prompt.");
      });
      if (token !== generation.current) return;
      const current = currentSource();
      // Same-source appends are included coherently at confirmation, after template IO.
      const model = buildCockpitWidgetAnalysisPrompt(template, {
        ...pending,
        activityLog: selectPiRpcActivityLogForSession(current, pending.sourceSessionId),
        capturedAt: Date.now(),
      });
      if (!model.hasEvidence) throw new Error("No eligible evidence remains in this widget.");
      const label = `Analyze ${WIDGET_ANALYSES[pending.widget].label.toLowerCase()}`;
      let id;
      try {
        id = openPiSession({
          showCockpit: true,
          label,
          sessionName: label,
          initialPrompt: model.prompt,
          shellContext: null,
          overrides,
        });
      } catch {
        throw new Error("Unable to start a widget analysis AI session.");
      }
      if (!id) throw new Error("Unable to start a widget analysis AI session.");
      generation.current += 1;
      setPending(null);
    } catch (error) {
      if (token !== generation.current) return;
      dispatch(workspaceErrorSet((error as Error).message));
      throw error;
    } finally {
      submitting.current = false;
    }
  };
  return {
    visible: Boolean(sourceSessionId),
    disabledReason,
    onAnalyze,
    confirmation: pending
      ? {
          requestId: pending.generation,
          title: `Analyze ${WIDGET_ANALYSES[pending.widget].label.toLowerCase()}`,
          onCancel,
          onStart,
        }
      : null,
  };
}
