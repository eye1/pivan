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
import {
  buildWorkspaceGuidedCreateTaskPrompt,
  prepareGuidedCreateTaskLaunchPrompt,
} from "../../features/session-launch/prompts/guidedCreateTaskPromptBuilder";
import { formatError } from "../../lib/format";
import { creatorSlugSessionName } from "../../lib/piSessionName";
import {
  piRpcCloseSession,
  piRpcPrepareGuidedImages,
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
import type { CreatorClaim } from "../../services/taskCreateSession";

async function retainSessionUnlessCloseConfirmed(sessionId: string): Promise<string | undefined> {
  try {
    await piRpcCloseSession(sessionId);
    return undefined;
  } catch {
    return sessionId;
  }
}

export const startGuidedCreateTaskSession = createAsyncThunk<
  { rpcSessionId: string; cockpitSessionId: number; prompt: string },
  {
    intake: GuidedCreateTaskIntake;
    sessionOverrides?: PiSessionOverrides | null;
    implementationOverrides?: PiSessionOverrides | null;
    delegation?: { claim: CreatorClaim; rpcSessionId: string; workspaceRoot: string };
  }
>(
  "guidedTaskCreation/startSession",
  async (
    { intake, sessionOverrides, implementationOverrides, delegation },
    { dispatch, getState, rejectWithValue },
  ) => {
    let startedSessionId: string | undefined;
    let sendAttempted = false;
    try {
      const workspace = (getState() as RootState).workspace.summary;
      if (!workspace) throw new Error("Workspace summary is not loaded.");

      if (delegation && workspace.root !== delegation.workspaceRoot)
        throw new Error("Creator workspace changed before launch.");
      const rpcSessionId = delegation?.rpcSessionId ?? createGuidedTaskSessionId();
      const preparedPrompt = intake.images?.length
        ? await prepareGuidedCreateTaskLaunchPrompt({ intake, workspace })
        : null;
      const prompt =
        preparedPrompt?.prompt ??
        (await buildWorkspaceGuidedCreateTaskPrompt({ intake, workspace }));
      const taskTypeLabel = guidedCreateTaskCategoryLabel(intake);
      const sessionName = intake.proposedSlug
        ? creatorSlugSessionName(intake.proposedSlug)
        : `Create task · ${taskTypeLabel}`;
      let sessionImages = intake.images;

      return await launchGuidedSession(
        { rpcSessionId, prompt, sessionName, autostart: Boolean(intake.autostartImplementation) },
        {
          ...(delegation
            ? {
                isCurrent: () =>
                  (getState() as RootState).workspace.summary?.root === delegation.workspaceRoot,
              }
            : {}),
          connecting: () => dispatch(sessionConnecting(rpcSessionId)),
          start: async () => {
            const id = await piRpcStartSession(rpcSessionId, undefined, {
              displayType: "creator",
              ...(delegation ? { creatorClaim: delegation.claim } : {}),
            });
            startedSessionId = rpcSessionId;
            return id;
          },
          ...(preparedPrompt
            ? {
                preparePrompt: async () => {
                  sessionImages = await piRpcPrepareGuidedImages(rpcSessionId, intake.images!);
                  return preparedPrompt.withImages(sessionImages);
                },
              }
            : {}),
          configureAutostart: () =>
            configureTaskAutostart(rpcSessionId, true, implementationOverrides),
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
              launchPreferenceCapabilities(
                () =>
                  !delegation ||
                  (getState() as RootState).workspace.summary?.root === delegation.workspaceRoot,
              ),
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
            dispatch(
              piRpcSessionRegistered({
                cockpitSessionId,
                rpcSessionId,
                label,
                launchIdentity: {
                  role: "creator",
                  epicId: intake.target.mode === "existing" ? intake.target.epicId : null,
                  createIntake: {
                    taskTypeLabel,
                    idea: intake.idea.trim(),
                    activityIdentityGeneration:
                      (getState() as RootState).piRpc.sessions[rpcSessionId]
                        ?.activityIdentityGeneration ?? 0,
                  },
                },
              }),
            );
          },
          land: (cockpitSessionId) => {
            if (delegation) return;
            dispatch(userLiveSessionChanged(cockpitSessionId));
            dispatch(sidebarViewChanged("pi-sessions"));
            dispatch(cockpitRailPanelSet("session"));
            dispatch(userCockpitShown());
            dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
          },
          running: () => dispatch(turnRunning(rpcSessionId)),
          sendPrompt: (text) => {
            sendAttempted = true;
            return sessionImages?.length
              ? piRpcSendInput(
                  rpcSessionId,
                  text,
                  sessionImages.map(({ tempPath, mimeType }) => ({ tempPath, mimeType })),
                )
              : piRpcSendInput(rpcSessionId, text);
          },
          warnings: (warnings) => {
            if (!delegation || warnings.length)
              dispatch(workspaceErrorSet(warnings.length > 0 ? warnings.join(" ") : null));
          },
        },
      );
    } catch (error) {
      let message = intake.images?.length
        ? "Could not prepare or start screenshot clarification. Keep the draft and retry after checking app/runtime availability."
        : formatError(error, "start guided task creation");
      if (intake.images?.length && startedSessionId) {
        if (!sendAttempted) {
          startedSessionId = await retainSessionUnlessCloseConfirmed(startedSessionId);
        }
        if (startedSessionId) {
          message =
            "Screenshot launch did not complete. The creator session may already have received the prompt. Close this dialog and inspect that AI session before continuing; do not launch again. Session: " +
            startedSessionId;
          dispatch(workspaceErrorSet(message));
          return rejectWithValue({ message, startedSessionId });
        }
      }
      if (
        !delegation ||
        (getState() as RootState).workspace.summary?.root === delegation.workspaceRoot
      )
        dispatch(workspaceErrorSet(message));
      return rejectWithValue(message);
    }
  },
);
