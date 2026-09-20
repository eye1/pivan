import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  createGuidedTaskSessionId,
  guidedCreateTaskCategoryLabel,
  type GuidedCreateTaskIntake,
} from "../../lib/guidedTaskCreation";
import { buildWorkspaceGuidedCreateTaskPrompt } from "../../promptTemplates/guidedCreateTaskPromptBuilder";
import { formatError } from "../../lib/format";
import {
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
  piRpcStartSession,
} from "../../services/piRpc";
import { applyDefaultPiModelPreference, formatPiModelLabel } from "../../lib/defaultPiModel";
import {
  applyDefaultPiThinkingLevelPreference,
  applyPiThinkingLevelForActiveModel,
} from "../../lib/defaultPiThinking";
import type { PiSessionOverrides } from "../../lib/piSessionOverrides";
import { LIVE_COCKPIT_TAB_ID } from "../../types";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../slices/harnessSlice";
import {
  initialPromptSent,
  sessionConnected,
  sessionConnecting,
  turnRunning,
} from "../slices/piRpcSlice";
import { userTabActivated } from "../slices/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
  workspaceErrorSet,
} from "../slices/uiPrefsSlice";
import type { RootState } from "../store";
import { rememberAutomaticSessionName } from "../piSessionNaming";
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

      dispatch(sessionConnecting(rpcSessionId));
      const cockpitSessionId = await piRpcStartSession(rpcSessionId);
      // Capture consent once at the native origin, before any creator can publish.
      const autostartWarning = intake.autostartImplementation
        ? await configureTaskAutostart(rpcSessionId, true)
            .then(() => null)
            .catch(
              () =>
                "Autostart unavailable: upgrade app/runtime together; created tickets require manual Kanban Start.",
            )
        : null;
      await piRpcSendRawAndWaitForResponse(
        rpcSessionId,
        JSON.stringify({ type: "set_session_name", name: sessionName }),
        ["set_session_name"],
      );

      // Failure to establish provenance preserves the name rather than blocking creation.
      await rememberAutomaticSessionName(rpcSessionId, sessionName).catch(() => {});

      // Apply explicit per-session overrides before the initial prompt. When no
      // explicit override is selected, fall back to the saved App Settings
      // default model/thinking level (matching Kanban Start precedence). Any
      // apply/default failure is non-fatal: collect a warning and proceed with
      // Pi defaults so Create task is not blocked.
      const overrideWarnings: string[] = autostartWarning ? [autostartWarning] : [];
      if (sessionOverrides?.model) {
        try {
          await piRpcSendRawAndWaitForResponse(
            rpcSessionId,
            JSON.stringify({
              type: "set_model",
              provider: sessionOverrides.model.provider,
              modelId: sessionOverrides.model.id,
            }),
            ["set_model"],
          );
        } catch (error) {
          overrideWarnings.push(
            `Model override could not be applied (${formatError(error, "apply model override")}).`,
          );
        }
      } else {
        const defaultModelResult = await applyDefaultPiModelPreference({
          sessionId: rpcSessionId,
          defaultModel: (getState() as RootState).uiPrefs.defaultPiModel,
        });
        if (defaultModelResult.warning) overrideWarnings.push(defaultModelResult.warning);
      }
      if (sessionOverrides?.thinkingLevel) {
        try {
          const thinkingResult = await applyPiThinkingLevelForActiveModel({
            sessionId: rpcSessionId,
            requestedLevel: sessionOverrides.thinkingLevel,
            requestLabel: "Pi thinking override",
            modelLabel: sessionOverrides.model ? formatPiModelLabel(sessionOverrides.model) : null,
          });
          if (thinkingResult.warning) overrideWarnings.push(thinkingResult.warning);
        } catch (error) {
          overrideWarnings.push(
            `Thinking override could not be applied (${formatError(error, "apply thinking override")}).`,
          );
        }
      } else {
        const defaultThinkingResult = await applyDefaultPiThinkingLevelPreference({
          sessionId: rpcSessionId,
          defaultLevel: (getState() as RootState).uiPrefs.defaultPiThinkingLevel,
          modelLabel: sessionOverrides?.model ? formatPiModelLabel(sessionOverrides.model) : null,
        });
        if (defaultThinkingResult.warning) overrideWarnings.push(defaultThinkingResult.warning);
      }

      dispatch(
        initialPromptSent({
          sessionId: rpcSessionId,
          text: prompt,
          source: "manual",
          cockpitSessionId,
        }),
      );
      dispatch(sessionConnected(rpcSessionId));
      dispatch(
        piRpcSessionRegistered({
          cockpitSessionId,
          rpcSessionId,
          label: sessionName,
        }),
      );
      dispatch(userLiveSessionChanged(cockpitSessionId));
      dispatch(sidebarViewChanged("pi-sessions"));
      dispatch(cockpitRailPanelSet("session"));
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      dispatch(turnRunning(rpcSessionId));
      await piRpcSendInput(rpcSessionId, prompt);
      dispatch(workspaceErrorSet(overrideWarnings.length > 0 ? overrideWarnings.join(" ") : null));
      return { rpcSessionId, cockpitSessionId, prompt };
    } catch (error) {
      const message = formatError(error, "start guided task creation");
      dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    }
  },
);
