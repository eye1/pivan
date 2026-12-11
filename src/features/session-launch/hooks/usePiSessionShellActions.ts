import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { AppDispatch, RootState } from "../../../store/store";
import type { WorkspaceSummary } from "../../../types";
import {
  createLaunchLifetime,
  launchOrdinarySession,
  applyLaunchPreferences,
  type LaunchLifetime,
} from "../application/index";
import { launchPreferenceCapabilities } from "../index";
import {
  restorePiResumePreferences,
  type SavedSessionSettings,
} from "../../session-interaction/adapters/resumePreferences";
import {
  initialPromptSent,
  sessionConnecting,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionConnected,
  turnRunning,
  userInputSent,
  sessionError,
} from "../../session-interaction/state/piRpcSlice";
import {
  piRpcSessionRegistered,
  piRpcSessionLabelChanged,
  userPendingPiSessionSelected,
} from "../../../store/slices/harnessSlice";
import {
  cockpitRailPanelSet,
  userCockpitShown,
  workspaceErrorSet,
} from "../../../store/slices/uiPrefsSlice";
import {
  captureSessionLaunchFocus,
  userSessionCockpitActivated,
} from "../../editor/state/tabsSlice";
import { useAppStore } from "../../../store/hooks";
import {
  piRpcStartSession,
  piRpcLoadSessionActivity,
  piRpcSendRaw,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
} from "../../../services/piRpc";
import { loadSelectedResumeSessionState } from "../../../store/thunks/piResumeSessionThunks";
import { formatError } from "../../../lib/format";
import {
  epicAssistantLaunchIdentity,
  validatedResumeGrouping,
  type PiSessionTabInfo,
  type RegisteredPiSessionTab,
} from "../domain/shellModel";
import type { PiSessionShellContextValue } from "./usePiSessionShell";
import { isPiSessionDisplayType } from "../../../shared/piSessionIdentity";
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

export function useRenamePiSession(
  dispatch: AppDispatch,
  registeredPiTabs: RegisteredPiSessionTab[],
  setPiTabs: Dispatch<SetStateAction<PiSessionTabInfo[]>>,
) {
  return useCallback<PiSessionShellContextValue["renamePiSession"]>(
    (sessionId, newName) => {
      const registered = registeredPiTabs.find((tab) => tab.sessionId === sessionId);
      if (registered?.cockpitSessionId !== undefined) {
        dispatch(
          piRpcSessionLabelChanged({
            cockpitSessionId: registered.cockpitSessionId,
            label: newName,
          }),
        );
      }
      setPiTabs((prev) => {
        const existing = prev.find((tab) => tab.sessionId === sessionId);
        if (existing) {
          return prev.map((tab) =>
            tab.sessionId === sessionId ? { ...tab, label: newName } : tab,
          );
        }
        return [
          ...prev,
          {
            sessionId,
            cockpitSessionId: registered?.cockpitSessionId ?? null,
            label: newName,
          },
        ];
      });
    },
    [dispatch, registeredPiTabs, setPiTabs],
  );
}

interface OpenSessionBindings {
  dispatch: AppDispatch;
  workspaceSummary: WorkspaceSummary | null;
  defaultPiModel: RootState["uiPrefs"]["defaultPiModel"];
  defaultPiThinkingLevel: RootState["uiPrefs"]["defaultPiThinkingLevel"];
  setPiTabs: Dispatch<SetStateAction<PiSessionTabInfo[]>>;
  setPiFocusCounter: Dispatch<SetStateAction<number>>;
  responseReadinessBySessionIdRef: RefObject<Map<string, LaunchLifetime>>;
}

export function useOpenPiSession({
  dispatch,
  workspaceSummary,
  defaultPiModel,
  defaultPiThinkingLevel,
  setPiTabs,
  setPiFocusCounter,
  responseReadinessBySessionIdRef,
}: OpenSessionBindings) {
  const workspaceRoot = workspaceSummary?.root ?? null;
  const { getState } = useAppStore();
  return useCallback<PiSessionShellContextValue["openPiSession"]>(
    (options) => {
      if (!workspaceRoot) return null;
      const restore = options?.resumeSession ? options.restore : undefined;
      const background = Boolean(restore);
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
        (resumeSession ? epicAssistantLaunchIdentity(resumeSession.label) : undefined) ??
        (resumeSession || openResumePicker
          ? undefined
          : { role: "other" as const, epicId: shellContext?.epicId });
      let savedSettings: SavedSessionSettings | undefined;
      let resumedEntries: Awaited<ReturnType<typeof piRpcLoadSessionActivity>>["entries"] = [];
      const responseReadiness = createLaunchLifetime();
      responseReadinessBySessionIdRef.current.set(sid, responseReadiness);

      dispatch(sessionConnecting(sid));
      if (resumeSession) dispatch(sessionRestorationStarted(sid));
      setPiTabs((prev) => [
        ...prev,
        {
          sessionId: sid,
          cockpitSessionId: null,
          label,
          launchIdentity: resumeSession ? options?.launchIdentity : launchIdentity,
          ...(resumeSession ? { resumeSessionPath: resumeSession.path } : {}),
        },
      ]);
      if (canLand?.()) dispatch(userPendingPiSessionSelected(sid));

      const selectedResumeSessionStartOptions = {
        sessionContext: shellContext,
        ...(launchIdentity ? { displayType: launchIdentity.role } : {}),
        ...(resumeSession ? { sessionPath: resumeSession.path } : {}),
      };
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
              const grouping = validatedResumeGrouping(history.savedEpicGrouping, workspaceSummary);
              const knownSavedType = isPiSessionDisplayType(grouping?.displayType);
              const explicitEpic = options?.launchIdentity?.epicId;
              const useSavedGrouping =
                grouping && (!explicitEpic || grouping.epicId === explicitEpic);
              if (knownSavedType && !options?.launchIdentity) {
                delete selectedResumeSessionStartOptions.displayType;
              }
              setPiTabs((tabs) =>
                tabs.map((tab) =>
                  tab.sessionId === sid
                    ? {
                        ...tab,
                        launchIdentity: knownSavedType ? options?.launchIdentity : launchIdentity,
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
              defaultModel: defaultPiModel,
              defaultThinking: defaultPiThinkingLevel,
              isCurrent,
            }),
          name: (name) =>
            piRpcSendRawAndWaitForResponse(
              sid,
              JSON.stringify({ type: "set_session_name", name }),
              ["set_session_name"],
            ),
          configure: (isCurrent) =>
            applyLaunchPreferences(
              {
                sessionId: sid,
                overrides,
                defaultModel: () => defaultPiModel,
                defaultThinking: () => defaultPiThinkingLevel,
                includeDefaultModelLabel: true,
              },
              launchPreferenceCapabilities(isCurrent),
              isCurrent,
            ),
          recordInitialPrompt: (cockpitSessionId, text) =>
            dispatch(
              initialPromptSent({ sessionId: sid, text, source: "manual", cockpitSessionId }),
            ),
          connected: (cockpitSessionId, warnings) => {
            dispatch(sessionConnected(sid));
            setPiTabs((prev) =>
              prev.map((t) => (t.sessionId === sid ? { ...t, cockpitSessionId } : t)),
            );
            dispatch(
              piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sid, label: sessionName }),
            );
            if (!background || warnings.length > 0) {
              dispatch(workspaceErrorSet(warnings.length > 0 ? warnings.join(" ") : null));
            }
            if (canLand?.() && getState().harness.liveCockpitSessionId === cockpitSessionId) {
              setPiFocusCounter((c) => c + 1);
            }
          },
          resumeSelected: (cockpitSessionId) =>
            loadSelectedResumeSessionState({
              dispatch,
              rpcSessionId: sid,
              cockpitSessionId,
              session: resumeSession!,
              launchDisplayType: options?.launchIdentity?.role,
              workspace: workspaceSummary ?? null,
              isCurrent: responseReadiness.isCurrent,
            }),
          sendRaw: (json) => piRpcSendRaw(sid, json),
          running: () => dispatch(turnRunning(sid)),
          sendPrompt: (text) => piRpcSendInput(sid, text),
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
          failed: (error, context) =>
            dispatch(
              sessionError({ sessionId: sid, message: formatError(error, context), quiet: false }),
            ),
        },
      ).finally(() => {
        if (resumeSession && responseReadiness.isCurrent()) {
          dispatch(sessionRestorationCompleted(sid));
          refreshPiRpcSessionSnapshot(sid);
        }
        if (responseReadinessBySessionIdRef.current.get(sid) === responseReadiness) {
          responseReadinessBySessionIdRef.current.delete(sid);
        }
      });
      return sid;
    },
    [
      defaultPiModel,
      defaultPiThinkingLevel,
      dispatch,
      getState,
      workspaceRoot,
      workspaceSummary,
      setPiTabs,
      setPiFocusCounter,
      responseReadinessBySessionIdRef,
    ],
  );
}
