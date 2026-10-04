import {
  launchGuidedSession,
  applyLaunchPreferences,
} from "../../features/session-launch/application/index";
import { launchPreferenceCapabilities } from "../../features/session-launch/index";
import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  createGuidedTaskSessionId,
  guidedCreateTaskCategoryLabel,
  type GuidedCreateTaskIntake,
} from "../../lib/guidedTaskCreation";
import { buildWorkspaceGuidedCreateTaskPrompt } from "../../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { formatError } from "../../lib/format";
import {
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
  piRpcStartSession,
} from "../../services/piRpc";
import type { PiSessionOverrides } from "../../lib/piSessionOverrides";
import { LIVE_COCKPIT_TAB_ID } from "../../shared/editorTabs";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../slices/harnessSlice";
import {
  initialPromptSent,
  sessionConnected,
  sessionConnecting,
  turnRunning,
} from "../../features/session-interaction/state/piRpcSlice";
import { userTabActivated } from "../../features/editor/state/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
  workspaceErrorSet,
} from "../slices/uiPrefsSlice";
import type { RootState } from "../store";
import { rememberAutomaticSessionName } from "../../features/session-launch/adapters/sessionNaming";
import { configureTaskAutostart } from "../../services/taskReady";

function sessionNameFor(intake: GuidedCreateTaskIntake) {
  const target =
    intake.target.mode === "existing"
      ? intake.target.epicId
      : intake.target.proposedEpicName?.trim()
        ? `new epic: ${intake.target.proposedEpicName.trim()}`
        : "new epic";
  return `Create task · ${guidedCreateTaskCategoryLabel(intake)} · ${target}`.slice(0, 120);
}

export const startGuidedCreateTaskSession = createAsyncThunk<
  { rpcSessionId: string; cockpitSessionId: number; prompt: string },
  { intake: GuidedCreateTaskIntake; sessionOverrides?: PiSessionOverrides | null }
>(
  "guidedTaskCreation/startSession",
  async ({ intake, sessionOverrides }, { dispatch, getState, rejectWithValue }) => {
    try {
      const workspace = (getState() as RootState).workspace.summary;
      if (!workspace) throw new Error("Workspace summary is not loaded.");

      const rpcSessionId = createGuidedTaskSessionId();
      const prompt = await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace });
      const sessionName = sessionNameFor(intake);

      return await launchGuidedSession(
        { rpcSessionId, prompt, sessionName, autostart: Boolean(intake.autostartImplementation) },
        {
          connecting: () => dispatch(sessionConnecting(rpcSessionId)),
          start: () => piRpcStartSession(rpcSessionId),
          configureAutostart: () => configureTaskAutostart(rpcSessionId, true),
          name: (name) =>
            piRpcSendRawAndWaitForResponse(
              rpcSessionId,
              JSON.stringify({ type: "set_session_name", name }),
              ["set_session_name"],
            ),
          rememberName: (name) => rememberAutomaticSessionName(rpcSessionId, name),
          configure: () =>
            applyLaunchPreferences(
              {
                sessionId: rpcSessionId,
                overrides: sessionOverrides,
                defaultModel: () => (getState() as RootState).uiPrefs.defaultPiModel,
                defaultThinking: () => (getState() as RootState).uiPrefs.defaultPiThinkingLevel,
                includeDefaultModelLabel: false,
              },
              launchPreferenceCapabilities(),
            ),
          recordPrompt: (cockpitSessionId, text) =>
            dispatch(
              initialPromptSent({
                sessionId: rpcSessionId,
                text,
                source: "manual",
                cockpitSessionId,
              }),
            ),
          connected: (cockpitSessionId, label) => {
            dispatch(sessionConnected(rpcSessionId));
            dispatch(piRpcSessionRegistered({ cockpitSessionId, rpcSessionId, label }));
          },
          land: (cockpitSessionId) => {
            dispatch(userLiveSessionChanged(cockpitSessionId));
            dispatch(sidebarViewChanged("pi-sessions"));
            dispatch(cockpitRailPanelSet("session"));
            dispatch(userCockpitShown());
            dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
          },
          running: () => dispatch(turnRunning(rpcSessionId)),
          sendPrompt: (text) => piRpcSendInput(rpcSessionId, text),
          warnings: (warnings) =>
            dispatch(workspaceErrorSet(warnings.length > 0 ? warnings.join(" ") : null)),
        },
      );
    } catch (error) {
      const message = formatError(error, "start guided task creation");
      dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    }
  },
);
