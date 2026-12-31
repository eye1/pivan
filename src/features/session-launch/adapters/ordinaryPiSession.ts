import { startBackgroundSessionJob } from "../../../app/commands/backgroundSessionStart";
import type { AppDispatch, RootState } from "../../../store/store";
import type { WorkspaceSummary } from "../../../types";
import {
  createLaunchLifetime,
  launchOrdinarySession,
  applyLaunchPreferences,
  type LaunchLifetime,
} from "../application/index";
import { launchPreferenceCapabilities } from "../index";
import { ExplicitModelSelectionError } from "../application/explicitModel";
import {
  restorePiResumePreferences,
  resumeDefaultsForHistory,
  type SavedSessionSettings,
} from "../../session-interaction/adapters/resumePreferences";
import {
  initialPromptSent,
  sessionConnecting,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionConnected,
  sessionDisconnected,
  turnRunning,
  userInputSent,
  sessionError,
} from "../../session-interaction/state/piRpcSlice";
import {
  piRpcSessionRegistered,
  userPendingPiSessionSelected,
} from "../../../store/slices/harnessSlice";
import {
  type AiSessionDefaults,
  cockpitRailPanelSet,
  userCockpitShown,
  workspaceErrorSet,
} from "../../../store/slices/uiPrefsSlice";
import { resolveRepairCleanupDefaults } from "../../../store/selectors/uiPrefsSelectors";
import {
  captureSessionLaunchFocus,
  userSessionCockpitActivated,
} from "../../editor/state/tabsSlice";
import {
  piRpcStartSession,
  piRpcCloseSession,
  piRpcLoadSessionActivity,
  piRpcSendRaw,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
} from "../../../services/piRpc";
import { loadSelectedResumeSessionState } from "../../../store/thunks/piResumeSessionThunks";
import { buildTaskPiRpcShellContext } from "../../../lib/piRpcShellContext";
import { inferTaskForResumedPiSession } from "../model/piSessionTaskInference";
import { formatError } from "../../../lib/format";
import { resumedLaunchIdentity, type PiSessionTabInfo } from "../domain/shellModel";
import type { PiSessionShellContextValue } from "../hooks/usePiSessionShell";
import {
  isEpicAssistantRole,
  isPiSessionDisplayType,
  validatedResumeGrouping,
  type PiSessionLaunchIdentity,
} from "../../../shared/piSessionIdentity";
import { refreshPiRpcSessionSnapshot } from "../../../services/piRpcRefresh";
import {
  RESUME_CONTINUE_INPUT,
  deriveResumeContinueDecision,
} from "../../../shared/piResumeContinue";
import { sessionDiagnostic } from "../../session-interaction/state/piRpcSlice";

let piTabCounter = 0;

export function generateDefaultSessionName() {
  piTabCounter += 1;
  return `Pi ${piTabCounter}`;
}

function defaultsForFreshSession(
  defaults: AiSessionDefaults,
  identity: PiSessionLaunchIdentity | undefined,
  defaultGroup?: "repairCleanup",
) {
  if (defaultGroup === "repairCleanup") return resolveRepairCleanupDefaults(defaults);
  return isEpicAssistantRole(identity?.role) ? defaults.epic : defaults.planner;
}

function identityStartOptions(identity?: PiSessionLaunchIdentity): {
  displayType?: PiSessionLaunchIdentity["role"];
  dutyEpicId?: string;
} {
  if (!identity) return {};
  return {
    displayType: identity.role,
    ...(identity.role === "duty" && identity.epicId ? { dutyEpicId: identity.epicId } : {}),
  };
}

export interface OrdinarySessionBindings {
  dispatch: AppDispatch;
  getState(): RootState;
  workspaceSummary: WorkspaceSummary | null;
  aiSessionDefaults: AiSessionDefaults;
  setPiTabs(update: (previous: PiSessionTabInfo[]) => PiSessionTabInfo[]): void;
  focus(): void;
  lifetimes: Map<string, LaunchLifetime>;
}

export function openOrdinaryPiSession(
  options: Parameters<PiSessionShellContextValue["openPiSession"]>[0],
  {
    dispatch,
    getState,
    workspaceSummary,
    aiSessionDefaults,
    setPiTabs,
    focus,
    lifetimes,
  }: OrdinarySessionBindings,
): string | null {
  const workspaceRoot = workspaceSummary?.root ?? null;
  if (!workspaceRoot) return null;
  const restore = options?.resumeSession ? options.restore : undefined;
  const backgroundStartLabel = options?.backgroundStartLabel;
  const background = Boolean(restore || backgroundStartLabel);
  const canLand = background
    ? undefined
    : (options?.canLand ?? captureSessionLaunchFocus(dispatch, getState));
  if (options?.showCockpit && !options.canLand && canLand?.()) {
    dispatch(cockpitRailPanelSet("session"));
    dispatch(userCockpitShown());
    dispatch(userSessionCockpitActivated());
  }
  const generatedLabel = generateDefaultSessionName();
  const sid = `pi-session-${crypto.randomUUID()}`;
  const label = options?.label?.trim() || options?.sessionName?.trim() || generatedLabel;
  const sessionName = label;
  const initialPrompt =
    options?.resumeSession || options?.openResumePicker
      ? undefined
      : options?.initialPrompt?.trim();
  const shellContext = options?.shellContext ?? null;
  const openResumePicker = Boolean(options?.openResumePicker);
  const resumeSession = options?.resumeSession?.path.trim() ? options.resumeSession : null;
  const overrides = resumeSession || openResumePicker ? undefined : options?.overrides;
  const launchIdentity =
    options?.launchIdentity ??
    (resumeSession || openResumePicker
      ? undefined
      : { role: "other" as const, epicId: shellContext?.epicId });
  let resumedIdentity = options?.launchIdentity;
  const freshDefaults = defaultsForFreshSession(
    aiSessionDefaults,
    launchIdentity,
    options?.defaultGroup,
  );
  let resumeDefaults = aiSessionDefaults.planner;
  let savedSettings: SavedSessionSettings | undefined;
  let resumedEntries: Awaited<ReturnType<typeof piRpcLoadSessionActivity>>["entries"] = [];
  const responseReadiness = createLaunchLifetime();
  lifetimes.set(sid, responseReadiness);

  dispatch(sessionConnecting(sid));
  if (resumeSession) dispatch(sessionRestorationStarted(sid));
  setPiTabs((prev) => [
    ...prev,
    {
      sessionId: sid,
      cockpitSessionId: null,
      label,
      launchIdentity,
      ...(resumeSession ? { resumeSessionPath: resumeSession.path } : {}),
    },
  ]);
  if (canLand?.()) dispatch(userPendingPiSessionSelected(sid));

  const selectedResumeSessionStartOptions = {
    sessionContext: shellContext,
    ...(overrides?.model ? { holdForModel: true } : {}),
    ...(!resumeSession && !openResumePicker ? { freshConversation: true } : {}),
    ...identityStartOptions(launchIdentity),
    ...(resumeSession ? { sessionPath: resumeSession.path } : {}),
  };
  const finishBackgroundStart = backgroundStartLabel
    ? startBackgroundSessionJob(dispatch, sid, workspaceRoot, backgroundStartLabel)
    : undefined;
  let promptAccepted = false;
  void launchOrdinarySession(
    {
      sessionId: sid,
      sessionName,
      initialPrompt,
      resume: resumeSession ? "selected" : openResumePicker ? "picker" : null,
    },
    responseReadiness,
    {
      start: async () => {
        if (resumeSession) {
          const history = await piRpcLoadSessionActivity(resumeSession.path);
          savedSettings = history.savedSettings;
          resumedEntries = history.entries;
          if (!responseReadiness.isCurrent()) throw new Error("Resume cancelled.");
          resumeDefaults = resumeDefaultsForHistory(
            aiSessionDefaults,
            history,
            resumeSession.path,
            workspaceSummary,
          );
          const grouping = validatedResumeGrouping(history.savedEpicGrouping, workspaceSummary);
          resumedIdentity = resumedLaunchIdentity(
            options?.launchIdentity,
            isPiSessionDisplayType(grouping?.displayType) ? grouping.displayType : undefined,
          );
          if (grouping?.displayType === "friction") {
            const restored = inferTaskForResumedPiSession({
              workspace: workspaceSummary ?? null,
              session: resumeSession,
              launchDisplayType: "friction",
            });
            if (restored) {
              selectedResumeSessionStartOptions.sessionContext = buildTaskPiRpcShellContext(
                restored.task,
              );
            }
          }
          const explicitEpic = options?.launchIdentity?.epicId;
          const useSavedGrouping = grouping && (!explicitEpic || grouping.epicId === explicitEpic);
          setPiTabs((tabs) =>
            tabs.map((tab) =>
              tab.sessionId === sid
                ? {
                    ...tab,
                    launchIdentity: resumedIdentity,
                    ...(useSavedGrouping
                      ? { savedGrouping: { ...grouping, path: resumeSession.path } }
                      : {}),
                  }
                : tab,
            ),
          );
        }
        return piRpcStartSession(sid, undefined, selectedResumeSessionStartOptions);
      },
      restore: (isCurrent) =>
        restorePiResumePreferences({
          sessionId: sid,
          savedSettings,
          defaultModel: resumeDefaults.model,
          defaultThinking: resumeDefaults.thinking,
          isCurrent,
        }),
      name: (name) =>
        piRpcSendRawAndWaitForResponse(sid, JSON.stringify({ type: "set_session_name", name }), [
          "set_session_name",
        ]),
      configure: (isCurrent) =>
        applyLaunchPreferences(
          {
            sessionId: sid,
            overrides,
            defaultModel: () => freshDefaults.model,
            defaultThinking: () => freshDefaults.thinking,
            includeDefaultModelLabel: true,
          },
          launchPreferenceCapabilities(isCurrent),
          isCurrent,
        ).catch(async (error: unknown) => {
          if (isCurrent() && error instanceof ExplicitModelSelectionError) {
            try {
              await piRpcCloseSession(sid);
              if (isCurrent()) dispatch(sessionDisconnected(sid));
            } catch {
              error.message += ` Could not confirm closure of session ${sid}.`;
            }
          }
          throw error;
        }),
      recordInitialPrompt: (cockpitSessionId, text) =>
        dispatch(initialPromptSent({ sessionId: sid, text, source: "manual", cockpitSessionId })),
      connected: (cockpitSessionId, warnings) => {
        dispatch(sessionConnected(sid));
        setPiTabs((prev) =>
          prev.map((t) => (t.sessionId === sid ? { ...t, cockpitSessionId } : t)),
        );
        dispatch(
          piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sid, label: sessionName }),
        );
        finishBackgroundStart?.();
        if (!background || warnings.length > 0) {
          dispatch(workspaceErrorSet(warnings.length > 0 ? warnings.join(" ") : null));
        }
        if (canLand?.() && getState().harness.liveCockpitSessionId === cockpitSessionId) {
          focus();
        }
      },
      resumeSelected: (cockpitSessionId) =>
        loadSelectedResumeSessionState({
          dispatch,
          rpcSessionId: sid,
          cockpitSessionId,
          session: resumeSession!,
          launchDisplayType: resumedIdentity?.role,
          workspace: workspaceSummary ?? null,
          isCurrent: responseReadiness.isCurrent,
        }),
      sendRaw: (json) => piRpcSendRaw(sid, json),
      running: () => dispatch(turnRunning(sid)),
      sendPrompt: async (text) => {
        try {
          await piRpcSendInput(sid, text);
          promptAccepted = responseReadiness.isCurrent();
        } catch (error) {
          if (!options?.onInitialPromptResult) throw error;
          if (responseReadiness.isCurrent()) {
            dispatch(
              sessionError({
                sessionId: sid,
                message: formatError(error, "send initial prompt"),
                quiet: false,
              }),
            );
          }
        }
      },
      restoredContinueInput: () => {
        if (!restore?.sendContinue) return null;
        const decision = deriveResumeContinueDecision(resumedEntries);
        if (decision.shouldSend) return RESUME_CONTINUE_INPUT;
        dispatch(
          sessionDiagnostic({
            sessionId: sid,
            message: "Not continued after restore: the session is waiting for your reply.",
          }),
        );
        return null;
      },
      sendRestoredContinue: async (text) => {
        dispatch(userInputSent({ sessionId: sid, text }));
        dispatch(turnRunning(sid));
        await piRpcSendInput(sid, text);
      },
      failed: (error, context) => {
        const message =
          error instanceof ExplicitModelSelectionError
            ? error.message
            : formatError(error, context);
        dispatch(sessionError({ sessionId: sid, message, quiet: false }));
        if (
          error instanceof ExplicitModelSelectionError &&
          getState().workspace.summary?.root === workspaceRoot
        )
          dispatch(workspaceErrorSet(message));
      },
    },
  ).finally(() => {
    options?.onInitialPromptResult?.(promptAccepted);
    finishBackgroundStart?.();
    if (resumeSession && responseReadiness.isCurrent()) {
      dispatch(sessionRestorationCompleted(sid));
      refreshPiRpcSessionSnapshot(sid);
    }
    if (lifetimes.get(sid) === responseReadiness) {
      lifetimes.delete(sid);
    }
  });
  return sid;
}
