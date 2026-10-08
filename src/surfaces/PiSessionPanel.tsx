import {
  createLaunchLifetime,
  launchOrdinarySession,
  closeSession,
  applyLaunchPreferences,
  type LaunchLifetime,
} from "../features/session-launch/application/index";
import { launchPreferenceCapabilities } from "../features/session-launch/index";
import {
  restorePiResumePreferences,
  type SavedSessionSettings,
} from "../features/session-interaction/adapters/resumePreferences";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userLiveSessionChanged,
  piRpcSessionRegistered,
  piRpcSessionLabelChanged,
  piRpcSessionUnregistered,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { selectPiStatuses } from "../features/session-interaction/state/piRpcSelectors";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import {
  cockpitRailPanelSet,
  userCockpitShown,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import {
  piRpcStartSession,
  piRpcLoadSessionActivity,
  piRpcCloseSession,
  piRpcSendRaw,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
} from "../services/piRpc";
import type { PiRpcShellContext } from "../services/piRpc";
import {
  initialPromptSent,
  sessionConnecting,
  sessionRestorationStarted,
  sessionRestorationCompleted,
  sessionConnected,
  sessionDisconnected,
  sessionRemoved,
  turnRunning,
  sessionError,
} from "../features/session-interaction/state/piRpcSlice";
import { onDevBridgeCommand, reportDevBridgeResult } from "../services/devBridgeEvents";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";
import { formatError } from "../lib/format";
import { isGuidedCreateTaskSessionReference } from "../lib/piSessionTaskAssociation";
import type { PiResumeSessionSummary } from "../types/piRpc";
import { renameOperatorSession } from "../features/session-launch/adapters/sessionNaming";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import {
  PiSessionShellContext,
  PiSessionSelectionContext,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import {
  buildPiSessionTabViews,
  findLiveRegisteredPiTab,
  mergePiSessionTabs,
  planPiSessionClose,
  shouldAutoFocusRegisteredPiSession,
  type PiSessionTabInfo,
} from "../features/session-launch/domain/shellModel";
import { PiSessionHarnessStack } from "../features/session-launch/ui/PiSessionShellPresentation";
import {
  isEmptyQuestionnaireDraft,
  type QuestionnaireDraft,
  type QuestionnaireDraftsByInstance,
} from "../features/session-interaction/domain/questionnaire";
import { loadSelectedResumeSessionState } from "../store/thunks/piResumeSessionThunks";

let piTabCounter = 0;

export function PiSessionShellProvider({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const workspaceRoot = workspaceSummary?.root ?? null;
  const taskProgressByPath = useMemo(
    () =>
      new Map(
        workspaceSummary?.epics.flatMap((epic) =>
          epic.tasks.map((task) => [task.path, task.progressPercent] as const),
        ) ?? [],
      ),
    [workspaceSummary],
  );
  const cockpitSessionsById = useAppSelector((s: RootState) => s.sessions.byId);
  const defaultPiModel = useAppSelector((s: RootState) => s.uiPrefs.defaultPiModel ?? null);
  const defaultPiThinkingLevel = useAppSelector(
    (s: RootState) => s.uiPrefs.defaultPiThinkingLevel ?? null,
  );
  const piStatuses = useAppSelector(selectPiStatuses);
  const registeredCockpitSessionIds = useAppSelector((s: RootState) => s.harness.piRpcSessionIds);
  const rpcSessionIdByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionIdByCockpitId,
  );
  const piSessionLabelByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionLabelByCockpitId ?? {},
  );
  const piSessionContextByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionContextByCockpitId ?? {},
  );
  const liveCockpitSessionId = useAppSelector((s: RootState) => s.harness.liveCockpitSessionId);
  const cockpitVisible = useAppSelector(selectCockpitVisible);
  const registeredPiTabs = useMemo(
    () =>
      registeredCockpitSessionIds.flatMap((cockpitSessionId) => {
        const sessionId = rpcSessionIdByCockpitId[cockpitSessionId];
        return sessionId
          ? [
              {
                cockpitSessionId,
                sessionId,
                label: piSessionLabelByCockpitId[cockpitSessionId],
                context: piSessionContextByCockpitId[cockpitSessionId] ?? null,
              },
            ]
          : [];
      }),
    [
      registeredCockpitSessionIds,
      rpcSessionIdByCockpitId,
      piSessionLabelByCockpitId,
      piSessionContextByCockpitId,
    ],
  );

  const [piTabs, setPiTabs] = useState<PiSessionTabInfo[]>([]);
  const [activePiSessionId, setActivePiSessionId] = useState<string | null>(null);
  const [inputDraftsBySessionId, setInputDraftsBySessionId] = useState<Record<string, string>>({});
  const [questionnaireDraftsBySessionId, setQuestionnaireDraftsBySessionId] = useState<
    Record<string, QuestionnaireDraftsByInstance>
  >({});
  const [piFocusCounter, setPiFocusCounter] = useState(0);
  const [harnessHost, setHarnessHost] = useState<HTMLDivElement | null>(null);
  const [fallbackHarnessHost, setFallbackHarnessHost] = useState<HTMLDivElement | null>(null);
  const autoFocusedRegisteredSessionRef = useRef<string | null>(null);
  const responseReadinessBySessionIdRef = useRef(new Map<string, LaunchLifetime>());

  const settleResponseReadiness = useCallback((sessionId: string, ready: boolean) => {
    const readiness = responseReadinessBySessionIdRef.current.get(sessionId);
    if (!readiness) return;
    if (ready) readiness.ready();
    else readiness.cancel();
  }, []);

  useEffect(
    () => () => {
      for (const readiness of responseReadinessBySessionIdRef.current.values()) {
        readiness.cancel();
      }
      responseReadinessBySessionIdRef.current.clear();
    },
    [],
  );

  const displayedPiTabs = useMemo(
    () => mergePiSessionTabs(registeredPiTabs, piTabs),
    [piTabs, registeredPiTabs],
  );
  const creationSessionIds = useMemo(
    () =>
      new Set(
        displayedPiTabs
          .filter((tab) =>
            isGuidedCreateTaskSessionReference({ rpcSessionId: tab.sessionId, label: tab.label }),
          )
          .map((tab) => tab.sessionId),
      ),
    [displayedPiTabs],
  );
  const liveRegisteredPiTab = findLiveRegisteredPiTab(registeredPiTabs, liveCockpitSessionId);
  const liveRegisteredSessionId = liveRegisteredPiTab?.sessionId ?? null;
  const effectiveActivePiSessionId = activePiSessionId ?? liveRegisteredSessionId;
  const tabs = useMemo(
    () =>
      buildPiSessionTabViews(displayedPiTabs, effectiveActivePiSessionId, piStatuses, {
        byTaskPath: taskProgressByPath,
        creationSessionIds,
        sessionsById: cockpitSessionsById,
        contextByCockpitId: piSessionContextByCockpitId,
      }),
    [
      displayedPiTabs,
      effectiveActivePiSessionId,
      piStatuses,
      taskProgressByPath,
      creationSessionIds,
      cockpitSessionsById,
      piSessionContextByCockpitId,
    ],
  );
  const activeTab = tabs.find((tab) => tab.sessionId === effectiveActivePiSessionId) ?? null;

  const setInputDraftForSession = useCallback((sessionId: string, value: string) => {
    setInputDraftsBySessionId((prev) => {
      if (value === "") {
        if (!(sessionId in prev)) return prev;
        const next = { ...prev };
        delete next[sessionId];
        return next;
      }
      if (prev[sessionId] === value) return prev;
      return { ...prev, [sessionId]: value };
    });
  }, []);

  const setQuestionnaireDraftForSession = useCallback(
    (sessionId: string, instanceKey: string, draft: QuestionnaireDraft) => {
      setQuestionnaireDraftsBySessionId((prev) => {
        const currentSessionDrafts = prev[sessionId] ?? {};
        if (isEmptyQuestionnaireDraft(draft)) {
          if (!(instanceKey in currentSessionDrafts)) return prev;
          const nextSessionDrafts = { ...currentSessionDrafts };
          delete nextSessionDrafts[instanceKey];
          const next = { ...prev };
          if (Object.keys(nextSessionDrafts).length === 0) delete next[sessionId];
          else next[sessionId] = nextSessionDrafts;
          return next;
        }
        return {
          ...prev,
          [sessionId]: {
            ...currentSessionDrafts,
            [instanceKey]: draft,
          },
        };
      });
    },
    [],
  );

  const clearQuestionnaireDraftForSession = useCallback(
    (sessionId: string, instanceKey: string) => {
      setQuestionnaireDraftsBySessionId((prev) => {
        const currentSessionDrafts = prev[sessionId];
        if (!currentSessionDrafts || !(instanceKey in currentSessionDrafts)) return prev;
        const nextSessionDrafts = { ...currentSessionDrafts };
        delete nextSessionDrafts[instanceKey];
        const next = { ...prev };
        if (Object.keys(nextSessionDrafts).length === 0) delete next[sessionId];
        else next[sessionId] = nextSessionDrafts;
        return next;
      });
    },
    [],
  );

  const clearQuestionnaireDraftsForSession = useCallback((sessionId: string) => {
    setQuestionnaireDraftsBySessionId((prev) => {
      if (!(sessionId in prev)) return prev;
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
  }, []);

  useEffect(() => {
    if (!liveRegisteredPiTab) return;
    if (
      !shouldAutoFocusRegisteredPiSession(
        liveRegisteredPiTab.sessionId,
        liveRegisteredPiTab.context,
      )
    ) {
      return;
    }
    if (autoFocusedRegisteredSessionRef.current === liveRegisteredPiTab.sessionId) return;

    autoFocusedRegisteredSessionRef.current = liveRegisteredPiTab.sessionId;
    setActivePiSessionId(liveRegisteredPiTab.sessionId);
    setPiFocusCounter((c) => c + 1);
  }, [liveRegisteredPiTab]);

  const showSessionCockpit = useCallback(() => {
    dispatch(cockpitRailPanelSet("session"));
    dispatch(userCockpitShown());
    dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
  }, [dispatch]);

  const renamePiSession = useCallback(
    (sessionId: string, newName: string) => {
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
    [dispatch, registeredPiTabs],
  );

  const commandRenamePiSession = useCallback(
    async (sessionId: string, newName: string) => {
      const trimmedName = newName.trim();
      if (!trimmedName) return;
      await renameOperatorSession(sessionId, trimmedName, (name) =>
        renamePiSession(sessionId, name),
      );
    },
    [renamePiSession],
  );

  const generateDefaultSessionName = useCallback(() => {
    piTabCounter += 1;
    return `Pi ${piTabCounter}`;
  }, []);

  const openPiSession = useCallback(
    (options?: {
      showCockpit?: boolean;
      overrides?: PiSessionOverrides;
      label?: string;
      sessionName?: string;
      initialPrompt?: string;
      shellContext?: PiRpcShellContext | null;
      openResumePicker?: boolean;
      resumeSession?: PiResumeSessionSummary;
    }) => {
      if (!workspaceRoot) return null;
      if (options?.showCockpit) showSessionCockpit();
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
      let savedSettings: SavedSessionSettings | undefined;
      const responseReadiness = createLaunchLifetime();
      responseReadinessBySessionIdRef.current.set(sid, responseReadiness);

      dispatch(sessionConnecting(sid));
      if (resumeSession) dispatch(sessionRestorationStarted(sid));
      setPiTabs((prev) => [...prev, { sessionId: sid, cockpitSessionId: null, label }]);
      setActivePiSessionId(sid);

      const selectedResumeSessionStartOptions = {
        sessionContext: shellContext,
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
              savedSettings = (await piRpcLoadSessionActivity(resumeSession.path)).savedSettings;
              if (!responseReadiness.isCurrent()) throw new Error("Resume cancelled.");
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
        if (resumeSession && responseReadiness.isCurrent())
          dispatch(sessionRestorationCompleted(sid));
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
      generateDefaultSessionName,
      showSessionCockpit,
      workspaceRoot,
      workspaceSummary,
    ],
  );

  const selectPiSession = useCallback(
    (sessionId: string, options?: { showSession?: boolean }) => {
      setActivePiSessionId(sessionId);
      const tab = displayedPiTabs.find((t) => t.sessionId === sessionId);
      if (tab?.cockpitSessionId != null) {
        dispatch(userLiveSessionChanged(tab.cockpitSessionId));
      }
      // T397 — selecting an individual Sidebar Pi session row always reveals
      // the singleton Cockpit and activates the live cockpit tab, but only
      // lands on the Session rail when Cockpit was not already visible. When
      // Cockpit is already open, the operator's active rail panel (Trace,
      // Plan, Diff, etc.) is preserved across session switches. Explicit
      // launch flows (openPiSession/dev-bridge) force Session via
      // showSessionCockpit(); card-dot navigation opts in with showSession.
      if (options?.showSession || !cockpitVisible) {
        dispatch(cockpitRailPanelSet("session"));
      }
      dispatch(userCockpitShown());
      dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID));
      setPiFocusCounter((c) => c + 1);
    },
    [cockpitVisible, dispatch, displayedPiTabs],
  );

  const closePiSession = useCallback(
    async (sessionId: string) => {
      const { closingTab, remainingLocalTabs, wasActive, nextActiveTab } = planPiSessionClose(
        sessionId,
        piTabs,
        displayedPiTabs,
        effectiveActivePiSessionId,
      );
      const closingCockpitSessionId = closingTab?.cockpitSessionId;

      await closeSession(responseReadinessBySessionIdRef.current.get(sessionId), {
        clearPresentation: () => {
          setPiTabs(remainingLocalTabs);
          setInputDraftForSession(sessionId, "");
          clearQuestionnaireDraftsForSession(sessionId);
          setActivePiSessionId((prev) => {
            const currentActiveSessionId = prev ?? effectiveActivePiSessionId;
            if (currentActiveSessionId !== sessionId) return prev;
            return nextActiveTab?.sessionId ?? null;
          });
        },
        clearFacts: () => {
          if (closingCockpitSessionId !== null && closingCockpitSessionId !== undefined) {
            dispatch(harnessSessionEnded({ sessionId: closingCockpitSessionId }));
            dispatch(cockpitSessionRemoved(closingCockpitSessionId));
            dispatch(diffRecordsClearedForSession(closingCockpitSessionId));
            dispatch(piRpcSessionUnregistered(closingCockpitSessionId));
            if (wasActive) {
              dispatch(userLiveSessionChanged(nextActiveTab?.cockpitSessionId ?? null));
            }
          }
          dispatch(sessionDisconnected(sessionId));
          dispatch(sessionRemoved(sessionId));
        },
        closeNative: () => {
          responseReadinessBySessionIdRef.current.delete(sessionId);
          return piRpcCloseSession(sessionId);
        },
      });
    },
    [
      dispatch,
      displayedPiTabs,
      effectiveActivePiSessionId,
      piTabs,
      setInputDraftForSession,
      clearQuestionnaireDraftsForSession,
    ],
  );

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;

    void onDevBridgeCommand((command) => {
      if (cancelled) return;
      if (command.type === "open-pi-session") {
        const sessionId = openPiSession({ showCockpit: true });
        void reportDevBridgeResult(command.requestId, { ok: true, sessionId });
        return;
      }
      if (command.type === "close-pi-session") {
        const targetSessionId = command.sessionId ?? effectiveActivePiSessionId;
        if (!targetSessionId) {
          const error = "close-pi-session requires an active AI session or sessionId";
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, { ok: false, error });
          return;
        }
        void closePiSession(targetSessionId)
          .then(() => {
            void reportDevBridgeResult(command.requestId, { ok: true, sessionId: targetSessionId });
          })
          .catch((error: unknown) => {
            void reportDevBridgeResult(command.requestId, {
              ok: false,
              error: formatError(error, "close AI session"),
            });
          });
        return;
      }
      if (command.type === "send-pi-input") {
        const targetSessionId = command.sessionId ?? effectiveActivePiSessionId;
        if (!targetSessionId || !command.text?.trim()) {
          const error = "send-pi-input requires an active AI session and text";
          console.warn(`[dev-bridge] ${error}`);
          void reportDevBridgeResult(command.requestId, { ok: false, error });
          return;
        }
        window.dispatchEvent(
          new CustomEvent("pivan-dev-bridge-send-pi-input", {
            detail: { sessionId: targetSessionId, text: command.text },
          }),
        );
        void reportDevBridgeResult(command.requestId, {
          ok: true,
          sessionId: targetSessionId,
          textLength: command.text.length,
        });
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [closePiSession, effectiveActivePiSessionId, openPiSession]);

  const registerHarnessHost = useCallback((node: HTMLDivElement | null) => {
    setHarnessHost(node);
  }, []);

  const contextValue = useMemo<PiSessionShellContextValue>(
    () => ({
      tabs,
      activePiSessionId,
      effectiveActivePiSessionId,
      activeTab,
      focusCounter: piFocusCounter,
      canOpenPiSession: Boolean(workspaceRoot),
      openPiSession,
      selectPiSession,
      renamePiSession,
      closePiSession,
      registerHarnessHost,
    }),
    [
      tabs,
      activePiSessionId,
      effectiveActivePiSessionId,
      activeTab,
      piFocusCounter,
      workspaceRoot,
      openPiSession,
      selectPiSession,
      renamePiSession,
      closePiSession,
      registerHarnessHost,
    ],
  );

  const portalHost = harnessHost ?? fallbackHarnessHost;

  return (
    <PiSessionShellContext.Provider value={contextValue}>
      <PiSessionSelectionContext.Provider value={selectPiSession}>
        {children}
      </PiSessionSelectionContext.Provider>
      <div
        ref={setFallbackHarnessHost}
        className="pi-session-hidden-runtime-host"
        aria-hidden="true"
      />
      {portalHost
        ? createPortal(
            <PiSessionHarnessStack
              tabs={tabs}
              effectiveActivePiSessionId={effectiveActivePiSessionId}
              focusCounter={piFocusCounter}
              renamePiSession={renamePiSession}
              commandRenamePiSession={commandRenamePiSession}
              generateDefaultSessionName={generateDefaultSessionName}
              inputDraftsBySessionId={inputDraftsBySessionId}
              setInputDraftForSession={setInputDraftForSession}
              questionnaireDraftsBySessionId={questionnaireDraftsBySessionId}
              setQuestionnaireDraftForSession={setQuestionnaireDraftForSession}
              clearQuestionnaireDraftForSession={clearQuestionnaireDraftForSession}
              onResponseListenerReady={(sessionId) => settleResponseReadiness(sessionId, true)}
            />,
            portalHost,
          )
        : null}
    </PiSessionShellContext.Provider>
  );
}

export {
  PiSessionHarnessDock,
  PiSessionsSidebarPane,
} from "../features/session-launch/ui/PiSessionShellPresentation";
