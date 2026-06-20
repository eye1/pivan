import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  buildGuidedCreateTaskPrompt,
  createGuidedTaskSessionId,
  guidedCreateTaskCategoryLabel,
  type GuidedCreateTaskIntake,
} from "../../lib/guidedTaskCreation";
import { formatError } from "../../lib/format";
import { piRpcSendInput, piRpcSendRaw, piRpcStartSession } from "../../services/piRpc";
import { applyDefaultPiModelPreference } from "../../lib/defaultPiModel";
import { applyDefaultPiThinkingLevelPreference } from "../../lib/defaultPiThinking";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../slices/harnessSlice";
import {
  initialPromptSent,
  sessionConnected,
  sessionConnecting,
  turnRunning,
} from "../slices/piRpcSlice";
import { workspaceErrorSet } from "../slices/uiPrefsSlice";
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
  { intake: GuidedCreateTaskIntake }
>(
  "guidedTaskCreation/startSession",
  async ({ intake }, { dispatch, getState, rejectWithValue }) => {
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
      const cockpitSessionId = await piRpcStartSession(rpcSessionId);
      await piRpcSendRaw(
        rpcSessionId,
        JSON.stringify({ type: "set_session_name", name: sessionName }),
      );
      const defaultModelResult = await applyDefaultPiModelPreference({
        sessionId: rpcSessionId,
        defaultModel: (getState() as RootState).uiPrefs.defaultPiModel,
      });
      const defaultThinkingResult = await applyDefaultPiThinkingLevelPreference({
        sessionId: rpcSessionId,
        defaultLevel: (getState() as RootState).uiPrefs.defaultPiThinkingLevel,
      });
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
      dispatch(turnRunning(rpcSessionId));
      await piRpcSendInput(rpcSessionId, prompt);
      dispatch(workspaceErrorSet(defaultThinkingResult.warning ?? defaultModelResult.warning));
      return { rpcSessionId, cockpitSessionId, prompt };
    } catch (error) {
      const message = formatError(error, "start guided task creation");
      dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    }
  },
);
