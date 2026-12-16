import { useCallback } from "react";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import { selectPiRpcActivityLogForSession } from "../../session-interaction/state/piRpcSelectors";
import type { PiSessionShellContextValue } from "../../session-launch/hooks/usePiSessionShell";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import {
  hasCockpitLaunchOrigin,
  matchesCockpitLaunchOrigin,
  widgetAnalysisDisabledReason,
  type CockpitLaunchOrigin,
} from "../domain/cockpitLaunchOrigins";
import { selectCockpitLaunchFacts } from "../state/cockpitLaunchSelectors";
import {
  buildRequiredCockpitWidgetAnalysisPrompt,
  WIDGET_ANALYSES,
  type CockpitAnalysisWidget,
} from "../model/cockpitWidgetAnalysisPrompt";
import { readBundledPromptTemplate } from "../../../services/promptTemplates";
import { useCockpitSessionConfirmation } from "./useCockpitSessionConfirmation";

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

const messages = {
  stale:
    "The source session context changed or is unavailable. Cancel and select the current widget again.",
  template: "Unable to load the widget analysis prompt.",
  launch: "Unable to start a widget analysis AI session.",
};

export function useCockpitWidgetAnalysisAction({
  canOpenPiSession,
  openPiSession,
}: Pick<
  PiSessionShellContextValue,
  "canOpenPiSession" | "openPiSession"
>): CockpitWidgetAnalysisAction {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const origin = useAppSelector(selectCockpitLaunchFacts);
  const disabledReason = widgetAnalysisDisabledReason(canOpenPiSession, origin);
  const { pending, request, cancel, start } = useCockpitSessionConfirmation<{
    origin: CockpitLaunchOrigin;
    widget: CockpitAnalysisWidget;
  }>();
  const onAnalyze = useCallback(
    (widget: CockpitAnalysisWidget) => {
      if (
        disabledReason ||
        !hasCockpitLaunchOrigin(origin) ||
        !matchesCockpitLaunchOrigin(origin, selectCockpitLaunchFacts(store.getState()))
      ) {
        dispatch(
          workspaceErrorSet(
            "The source session context changed or is unavailable. Select the current widget and try again.",
          ),
        );
        return;
      }
      request({ origin, widget });
    },
    [disabledReason, origin, store, dispatch, request],
  );
  const widgetLabel = pending && WIDGET_ANALYSES[pending.widget].label.toLowerCase();
  const onStart = (overrides?: PiSessionOverrides) =>
    start({
      messages,
      readCurrentOrigin: ({ origin }) => {
        const state = store.getState();
        return canOpenPiSession &&
          matchesCockpitLaunchOrigin(origin, selectCockpitLaunchFacts(state))
          ? () => selectPiRpcActivityLogForSession(state, origin.sourceSessionId)
          : null;
      },
      readTemplate: () => readBundledPromptTemplate("cockpit-widget-analysis"),
      buildPrompt: (template, { widget, origin }, readActivity) =>
        buildRequiredCockpitWidgetAnalysisPrompt(template, {
          ...origin,
          widget,
          activityLog: readActivity(),
          capturedAt: Date.now(),
        }),
      openSession: (initialPrompt) =>
        openPiSession({
          backgroundStartLabel: `Starting analysis: ${widgetLabel}`,
          label: `Analyze ${widgetLabel}`,
          sessionName: `Analyze ${widgetLabel}`,
          initialPrompt,
          shellContext: null,
          overrides,
        }),
    });
  return {
    visible: Boolean(origin.sourceSessionId),
    disabledReason,
    onAnalyze,
    confirmation: pending
      ? {
          requestId: pending.generation,
          title: `Analyze ${widgetLabel}`,
          onCancel: cancel,
          onStart,
        }
      : null,
  };
}
