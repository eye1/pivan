import { launchGuidedSession, applyLaunchPreferences } from "../application/index";
import { launchPreferenceCapabilities } from "../index";
import { ExplicitModelSelectionError } from "../application/explicitModel";
import { createAsyncThunk } from "@reduxjs/toolkit";
import {
  createGuidedTaskSessionId,
  guidedCreateTaskCategoryLabel,
  type GuidedCreateTaskIntake,
} from "../prompts/guidedTaskCreation";
import {
  buildWorkspaceGuidedCreateTaskPrompt,
  prepareGuidedCreateTaskLaunchPrompt,
} from "../prompts/guidedCreateTaskPromptBuilder";
import { formatError } from "../../../lib/format";
import { creatorSlugSessionName } from "../../../lib/piSessionName";
import {
  piRpcCloseSession,
  piRpcPrepareGuidedImages,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
  piRpcStartSession,
} from "../../../services/piRpc";
import type { PiSessionOverrides } from "../../../lib/piSessionOverrides";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../../../store/slices/harnessSlice";
import {
  initialPromptSent,
  sessionConnected,
  sessionConnecting,
  sessionError,
  sessionRemoved,
  turnRunning,
} from "../../session-interaction/state/piRpcSlice";
import {
  captureSessionLaunchFocus,
  userSessionCockpitActivated,
} from "../../editor/state/tabsSlice";
import {
  cockpitRailPanelSet,
  sidebarViewChanged,
  userCockpitShown,
  workspaceErrorSet,
} from "../../../store/slices/uiPrefsSlice";
import type { RootState } from "../../../store/store";
import {
  defaultsForFreshSession,
  selectAiSessionDefaults,
} from "../../../store/selectors/uiPrefsSelectors";
import { rememberAutomaticSessionName } from "../adapters/sessionNaming";
import { setCreatorOptions } from "../../../services/creatorOptions";
import type { CreatorClaim } from "../../../services/taskCreateSession";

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
    delegation?: {
      claim: CreatorClaim;
      rpcSessionId: string;
      workspaceRoot: string;
      brief?: string;
    };
  }
>(
  "guidedTaskCreation/startSession",
  async ({ intake, sessionOverrides, delegation }, { dispatch, getState, rejectWithValue }) => {
    let startedSessionId: string | undefined;
    let sendAttempted = false;
    try {
      const workspace = (getState() as RootState).workspace.summary;
      if (!workspace) throw new Error("Workspace summary is not loaded.");

      if (delegation && workspace.root !== delegation.workspaceRoot)
        throw new Error("Creator workspace changed before launch.");
      const canLand = delegation
        ? undefined
        : captureSessionLaunchFocus(dispatch, () => getState() as RootState);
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

      const autostart = Boolean(intake.autostartImplementation);
      const assistantId = delegation ? undefined : intake.assistantId;
      return await launchGuidedSession(
        { rpcSessionId, prompt, sessionName, autostart, assistantId, fromDialog: !delegation },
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
              freshConversation: true,
              taskGuidanceRole: "guided-create",
              creatorEpicId: intake.epicId,
              ...(sessionOverrides?.model ? { holdForModel: true } : {}),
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
          configureCreator: () => setCreatorOptions(rpcSessionId, autostart, assistantId),
          name: (name) =>
            piRpcSendRawAndWaitForResponse(
              rpcSessionId,
              JSON.stringify({ type: "set_session_name", name }),
              ["set_session_name"],
            ),
          rememberName: (name) => rememberAutomaticSessionName(rpcSessionId, name),
          configure: () => {
            const defaults = () =>
              defaultsForFreshSession(selectAiSessionDefaults(getState() as RootState));
            return applyLaunchPreferences(
              {
                sessionId: rpcSessionId,
                overrides: sessionOverrides,
                defaultModel: () => defaults().model,
                defaultThinking: () => defaults().thinking,
                includeDefaultModelLabel: false,
              },
              launchPreferenceCapabilities(
                () =>
                  !delegation ||
                  (getState() as RootState).workspace.summary?.root === delegation.workspaceRoot,
              ),
            );
          },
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
                  epicId: intake.epicId,
                  createIntake: {
                    taskTypeLabel,
                    idea: delegation ? intake.idea : intake.idea.trim(),
                    ...(delegation ? { delegated: { brief: delegation.brief ?? null } } : {}),
                    activityIdentityGeneration:
                      (getState() as RootState).piRpc.sessions[rpcSessionId]
                        ?.activityIdentityGeneration ?? 0,
                  },
                },
              }),
            );
          },
          land: (cockpitSessionId) => {
            if (!canLand?.()) return;
            dispatch(userLiveSessionChanged(cockpitSessionId));
            dispatch(sidebarViewChanged("pi-sessions"));
            dispatch(cockpitRailPanelSet("session"));
            dispatch(userCockpitShown());
            dispatch(userSessionCockpitActivated());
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
      if (error instanceof ExplicitModelSelectionError && startedSessionId && !sendAttempted) {
        const sessionId = startedSessionId;
        const retained = await retainSessionUnlessCloseConfirmed(sessionId);
        const message = retained
          ? `${error.message} Could not confirm closure of session ${sessionId}.`
          : error.message;
        if (retained) dispatch(sessionError({ sessionId, message }));
        else dispatch(sessionRemoved(sessionId));
        if (!delegation) dispatch(workspaceErrorSet(message));
        return rejectWithValue({
          message,
          modelRefused: !retained,
          ...(retained ? { startedSessionId: sessionId } : {}),
        });
      }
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
