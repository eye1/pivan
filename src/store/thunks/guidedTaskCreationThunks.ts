import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  createGuidedTaskSessionId,
  guidedCreateTaskCategoryLabel,
  type GuidedCreateTaskIntake,
} from "../../lib/guidedTaskCreation";
import { buildGuidedCreateTaskPrompt } from "../../promptTemplates/guidedCreateTaskPromptBuilder";
import { formatError } from "../../lib/format";
import { piRpcSendInput, piRpcSendRaw, piRpcStartSession } from "../../services/piRpc";
import { applyDefaultPiModelPreference } from "../../lib/defaultPiModel";
import { applyDefaultPiThinkingLevelPreference } from "../../lib/defaultPiThinking";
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

function sessionNameFor(intake: GuidedCreateTaskIntake, sessionId: string) {
  const target =
    intake.target.mode === "existing"
      ? intake.target.epicId
      : `new-epic-${intake.target.proposedEpicName
          .replace(/[^a-z0-9]+/gi, "-")
          .replace(/^-|-$/g, "")
          .toLowerCase()}`;
  const category = guidedCreateTaskCategoryLabel(intake).replace(/[^a-z0-9]+/gi, "-");
  return `Create task ${category} ${target} ${sessionId}`.slice(0, 120);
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
      const prompt = buildGuidedCreateTaskPrompt({ intake, workspace });
      const sessionName = sessionNameFor(intake, rpcSessionId);
      const targetLabel =
        intake.target.mode === "existing"
          ? intake.target.epicId
          : `new epic: ${intake.target.proposedEpicName}`;

      dispatch(sessionConnecting(rpcSessionId));
      const cockpitSessionId = await piRpcStartSession(rpcSessionId, undefined, {
        piHypaRuntimeCompressionEnabled: (getState() as RootState).uiPrefs
          .piHypaRuntimeCompressionEnabled,
      });
      await piRpcSendRaw(
        rpcSessionId,
        JSON.stringify({ type: "set_session_name", name: sessionName }),
      );

      // Apply explicit per-session overrides before the initial prompt. When no
      // explicit override is selected, fall back to the saved App Settings
      // default model/thinking level (matching Kanban Start precedence). Any
      // apply/default failure is non-fatal: collect a warning and proceed with
      // Pi defaults so Create task is not blocked.
      const overrideWarnings: string[] = [];
      if (sessionOverrides?.model) {
        try {
          await piRpcSendRaw(
            rpcSessionId,
            JSON.stringify({
              type: "set_model",
              provider: sessionOverrides.model.provider,
              modelId: sessionOverrides.model.id,
            }),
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
          await piRpcSendRaw(
            rpcSessionId,
            JSON.stringify({ type: "set_thinking_level", level: sessionOverrides.thinkingLevel }),
          );
        } catch (error) {
          overrideWarnings.push(
            `Thinking override could not be applied (${formatError(error, "apply thinking override")}).`,
          );
        }
      } else {
        const defaultThinkingResult = await applyDefaultPiThinkingLevelPreference({
          sessionId: rpcSessionId,
          defaultLevel: (getState() as RootState).uiPrefs.defaultPiThinkingLevel,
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
          label: `Create task · ${guidedCreateTaskCategoryLabel(intake)} · ${targetLabel}`,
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
