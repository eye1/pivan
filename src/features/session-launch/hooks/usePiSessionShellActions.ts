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
  sessionError,
} from "../../session-interaction/state/piRpcSlice";
import {
  piRpcSessionRegistered,
  piRpcSessionLabelChanged,
  userLiveSessionChanged,
} from "../../../store/slices/harnessSlice";
import {
  cockpitRailPanelSet,
  userCockpitShown,
  workspaceErrorSet,
} from "../../../store/slices/uiPrefsSlice";
import { userTabActivated } from "../../editor/state/tabsSlice";
import {
  piRpcStartSession,
  piRpcLoadSessionActivity,
  piRpcSendRaw,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
} from "../../../services/piRpc";
import { loadSelectedResumeSessionState } from "../../../store/thunks/piResumeSessionThunks";
import { LIVE_COCKPIT_TAB_ID } from "../../../shared/editorTabs";
import { formatError } from "../../../lib/format";
import {
  epicAssistantLaunchIdentity,
  type PiSessionTabInfo,
  type RegisteredPiSessionTab,
} from "../domain/shellModel";
import type { PiSessionShellContextValue } from "./usePiSessionShell";
import { isPiSessionDisplayType } from "../../../shared/piSessionIdentity";
import { refreshPiRpcSessionSnapshot } from "../../../services/piRpcRefresh";

let piTabCounter = 0;

export function generateDefaultSessionName() {
  piTabCounter += 1;
  return `Pi ${piTabCounter}`;
}

// Each memoized action needs its own lexical scope. Defining these callbacks in
// the provider lets alternating dependency updates chain old render environments
// (and their workspace summaries), even when a callback never reads that data.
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
  setActivePiSessionId: Dispatch<SetStateAction<string | null>>;
  setPiFocusCounter: Dispatch<SetStateAction<number>>;
  responseReadinessBySessionIdRef: RefObject<Map<string, LaunchLifetime>>;
}

export function useOpenPiSession({
  dispatch,
  workspaceSummary,
  defaultPiModel,
  defaultPiThinkingLevel,
  setPiTabs,
  setActivePiSessionId,
  setPiFocusCounter,
  responseReadinessBySessionIdRef,
}: OpenSessionBindings) {
  const workspaceRoot = workspaceSummary?.root ?? null;
  return useCallback<PiSessionShellContextValue["openPiSession"]>(
    (options) => {
      if (!workspaceRoot) return null;
      if (options?.showCockpit) {
        dispatch(cockpitRailPanelSet("session"));
        dispatch(userCockpitShown());
        dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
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
          // Capture the selected saved identity once, not a temporary or later cosmetic name.
          launchIdentity: resumeSession ? options?.launchIdentity : launchIdentity,
          ...(resumeSession ? { resumeSessionPath: resumeSession.path } : {}),
        },
      ]);
      setActivePiSessionId(sid);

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
              if (!responseReadiness.isCurrent()) throw new Error("Resume cancelled.");
              const grouping = history.savedEpicGrouping;
              const validGrouping =
                grouping?.workspaceRoot === workspaceRoot &&
                (grouping.epicId === null ||
                  (/^E\d{4}$/.test(grouping.epicId) &&
                    workspaceSummary?.epics.some((epic) => epic.id === grouping.epicId)));
              // Durable type wins over legacy name recognition, not over explicit
              // fresh caller intent. Cosmetic names cannot rewrite known metadata.
              const knownSavedType = validGrouping && isPiSessionDisplayType(grouping.displayType);
              if (knownSavedType && !options?.launchIdentity) {
                delete selectedResumeSessionStartOptions.displayType;
              }
              setPiTabs((tabs) =>
                tabs.map((tab) =>
                  tab.sessionId === sid
                    ? {
                        ...tab,
                        launchIdentity: knownSavedType ? options?.launchIdentity : launchIdentity,
                        ...(validGrouping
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
            dispatch(userLiveSessionChanged(cockpitSessionId));
            dispatch(workspaceErrorSet(warnings.length > 0 ? warnings.join(" ") : null));
            setPiFocusCounter((c) => c + 1);
          },
          resumeSelected: (cockpitSessionId) =>
            loadSelectedResumeSessionState({
              dispatch,
              rpcSessionId: sid,
              cockpitSessionId,
              session: resumeSession!,
              workspace: workspaceSummary ?? null,
              workspaceRoot,
              isCurrent: responseReadiness.isCurrent,
            }),
          sendRaw: (json) => piRpcSendRaw(sid, json),
          running: () => dispatch(turnRunning(sid)),
          sendPrompt: (text) => piRpcSendInput(sid, text),
          failed: (error, context) =>
            dispatch(
              sessionError({ sessionId: sid, message: formatError(error, context), quiet: false }),
            ),
        },
      ).finally(() => {
        if (resumeSession && responseReadiness.isCurrent()) {
          dispatch(sessionRestorationCompleted(sid));
          // Startup/preference snapshots may arrive while restoration rejects scalars.
          // Read again only after the exact selected history is ready to accept them.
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
      workspaceRoot,
      workspaceSummary,
      setPiTabs,
      setActivePiSessionId,
      setPiFocusCounter,
      responseReadinessBySessionIdRef,
    ],
  );
}
