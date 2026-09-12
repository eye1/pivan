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
import { selectPiStatuses } from "../store/selectors/piRpcSelectors";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import {
  cockpitRailPanelSet,
  userCockpitShown,
  workspaceErrorSet,
} from "../store/slices/uiPrefsSlice";
import { userTabActivated } from "../store/slices/tabsSlice";
import {
  piRpcStartSession,
  piRpcCloseSession,
  piRpcSendRaw,
  piRpcSendInput,
  piRpcSendRawAndWaitForResponse,
} from "../services/piRpc";
import type { PiRpcShellContext } from "../services/piRpc";
import { applyDefaultPiModelPreference } from "../lib/defaultPiModel";
import {
  applyDefaultPiThinkingLevelPreference,
  applyPiThinkingLevelForActiveModel,
} from "../lib/defaultPiThinking";
import {
  initialPromptSent,
  sessionConnecting,
  sessionConnected,
  sessionDisconnected,
  sessionRemoved,
  turnRunning,
  sessionError,
} from "../store/slices/piRpcSlice";
import { onDevBridgeCommand, reportDevBridgeResult } from "../services/devBridgeEvents";
import type { PiSessionOverrides } from "../lib/piSessionOverrides";
import { formatError } from "../lib/format";
import type { PiResumeSessionSummary } from "../types/piRpc";
import { renameOperatorSession } from "../store/piSessionNaming";
import { LIVE_COCKPIT_TAB_ID } from "../types";
import {
  PiSessionShellContext,
  PiSessionSelectionContext,
  type PiSessionShellContextValue,
} from "../hooks/usePiSessionShell";
import {
  buildPiSessionTabViews,
  findLiveRegisteredPiTab,
  mergePiSessionTabs,
  planPiSessionClose,
  shouldAutoFocusRegisteredPiSession,
  type PiSessionTabInfo,
} from "../lib/piSessionShellModel";
import { PiSessionHarnessStack } from "../components/PiSessionShellPresentation";
import {
  isEmptyQuestionnaireDraft,
  type QuestionnaireDraft,
  type QuestionnaireDraftsByInstance,
} from "../lib/questionnaire";
import { loadSelectedResumeSessionState } from "../store/thunks/piResumeSessionThunks";

interface PiRpcResponseReadiness {
  promise: Promise<boolean>;
  settle: (ready: boolean) => void;
  cancelled: boolean;
}

function createPiRpcResponseReadiness(): PiRpcResponseReadiness {
  let resolve: (ready: boolean) => void = () => undefined;
  const promise = new Promise<boolean>((next) => {
    resolve = next;
  });
  let settled = false;
  return {
    promise,
    cancelled: false,
    settle: (ready) => {
      if (settled) return;
      settled = true;
      resolve(ready);
    },
  };
}

let piTabCounter = 0;

export function PiSessionShellProvider({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const workspaceRoot = workspaceSummary?.root ?? null;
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
  const responseReadinessBySessionIdRef = useRef(new Map<string, PiRpcResponseReadiness>());

  const settleResponseReadiness = useCallback((sessionId: string, ready: boolean) => {
    const readiness = responseReadinessBySessionIdRef.current.get(sessionId);
    if (!readiness) return;
    if (!ready) readiness.cancelled = true;
    readiness.settle(ready);
  }, []);

  useEffect(
    () => () => {
      for (const readiness of responseReadinessBySessionIdRef.current.values()) {
        readiness.cancelled = true;
        readiness.settle(false);
      }
      responseReadinessBySessionIdRef.current.clear();
    },
    [],
  );

  const displayedPiTabs = useMemo(
    () => mergePiSessionTabs(registeredPiTabs, piTabs),
    [piTabs, registeredPiTabs],
  );
  const liveRegisteredPiTab = findLiveRegisteredPiTab(registeredPiTabs, liveCockpitSessionId);
  const liveRegisteredSessionId = liveRegisteredPiTab?.sessionId ?? null;
  const effectiveActivePiSessionId = activePiSessionId ?? liveRegisteredSessionId;
  const tabs = useMemo(
    () => buildPiSessionTabViews(displayedPiTabs, effectiveActivePiSessionId, piStatuses),
    [displayedPiTabs, effectiveActivePiSessionId, piStatuses],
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
      const initialPrompt = options?.initialPrompt?.trim();
      const shellContext = options?.shellContext ?? null;
      const openResumePicker = Boolean(options?.openResumePicker);
      const resumeSession = options?.resumeSession?.path.trim() ? options.resumeSession : null;
      const overrides = options?.overrides;
      const responseReadiness =
        openResumePicker || resumeSession ? createPiRpcResponseReadiness() : null;
      if (responseReadiness) {
        responseReadinessBySessionIdRef.current.set(sid, responseReadiness);
      }

      dispatch(sessionConnecting(sid));
      setPiTabs((prev) => [...prev, { sessionId: sid, cockpitSessionId: null, label }]);
      setActivePiSessionId(sid);

      const selectedResumeSessionStartOptions = {
        sessionContext: shellContext,
        ...(resumeSession ? { sessionPath: resumeSession.path } : {}),
      };
      void piRpcStartSession(sid, undefined, selectedResumeSessionStartOptions).then(
        async (cockpitSessionId) => {
          const overrideWarnings: string[] = [];

          try {
            await piRpcSendRawAndWaitForResponse(
              sid,
              JSON.stringify({ type: "set_session_name", name: sessionName }),
              ["set_session_name"],
            );
          } catch (error) {
            dispatch(
              sessionError({
                sessionId: sid,
                message: formatError(error, "initialize AI session name"),
                quiet: false,
              }),
            );
            settleResponseReadiness(sid, false);
            responseReadinessBySessionIdRef.current.delete(sid);
            return;
          }

          // Apply explicit per-session overrides before defaults, matching
          // Kanban Start and guided Create task precedence. When no explicit
          // override is selected, fall back to the saved App Settings
          // default model/thinking level. Any apply/default failure is
          // non-fatal: collect a warning and proceed with Pi defaults.
          if (overrides?.model) {
            try {
              await piRpcSendRawAndWaitForResponse(
                sid,
                JSON.stringify({
                  type: "set_model",
                  provider: overrides.model.provider,
                  modelId: overrides.model.id,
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
              sessionId: sid,
              defaultModel: defaultPiModel,
            });
            if (defaultModelResult.warning) overrideWarnings.push(defaultModelResult.warning);
          }

          if (overrides?.thinkingLevel) {
            try {
              const thinkingResult = await applyPiThinkingLevelForActiveModel({
                sessionId: sid,
                requestedLevel: overrides.thinkingLevel,
                requestLabel: "Pi thinking override",
                modelLabel: overrides.model
                  ? `${overrides.model.provider}/${overrides.model.id}`
                  : defaultPiModel
                    ? `${defaultPiModel.provider}/${defaultPiModel.id}`
                    : null,
              });
              if (thinkingResult.warning) overrideWarnings.push(thinkingResult.warning);
            } catch (error) {
              overrideWarnings.push(
                `Thinking override could not be applied (${formatError(error, "apply thinking override")}).`,
              );
            }
          } else {
            const defaultThinkingResult = await applyDefaultPiThinkingLevelPreference({
              sessionId: sid,
              defaultLevel: defaultPiThinkingLevel,
              modelLabel: overrides?.model
                ? `${overrides.model.provider}/${overrides.model.id}`
                : defaultPiModel
                  ? `${defaultPiModel.provider}/${defaultPiModel.id}`
                  : null,
            });
            if (defaultThinkingResult.warning) overrideWarnings.push(defaultThinkingResult.warning);
          }

          if (initialPrompt) {
            dispatch(
              initialPromptSent({
                sessionId: sid,
                text: initialPrompt,
                source: "manual",
                cockpitSessionId,
              }),
            );
          }
          dispatch(sessionConnected(sid));
          setPiTabs((prev) =>
            prev.map((t) => (t.sessionId === sid ? { ...t, cockpitSessionId } : t)),
          );
          dispatch(
            piRpcSessionRegistered({ cockpitSessionId, rpcSessionId: sid, label: sessionName }),
          );
          dispatch(userLiveSessionChanged(cockpitSessionId));
          dispatch(
            workspaceErrorSet(overrideWarnings.length > 0 ? overrideWarnings.join(" ") : null),
          );
          setPiFocusCounter((c) => c + 1);
          if (responseReadiness && (openResumePicker || resumeSession)) {
            const responseListenerReady = await responseReadiness.promise;
            if (!responseListenerReady || responseReadiness.cancelled) return;
            try {
              if (resumeSession) {
                await loadSelectedResumeSessionState({
                  dispatch,
                  rpcSessionId: sid,
                  cockpitSessionId,
                  session: resumeSession,
                  workspace: workspaceSummary ?? null,
                  workspaceRoot,
                });
                // Start in the selected file so native origin recovery and the
                // child environment agree before any producer can run.
                await piRpcSendRaw(sid, JSON.stringify({ type: "get_state" }));
                await piRpcSendRaw(sid, JSON.stringify({ type: "get_messages" }));
              } else {
                await piRpcSendRaw(sid, JSON.stringify({ type: "list_sessions" }));
              }
            } catch (error) {
              dispatch(
                sessionError({
                  sessionId: sid,
                  message: formatError(
                    error,
                    resumeSession ? "resume selected session" : "open resume picker",
                  ),
                  quiet: false,
                }),
              );
            } finally {
              responseReadinessBySessionIdRef.current.delete(sid);
            }
          }
          if (initialPrompt) {
            dispatch(turnRunning(sid));
            await piRpcSendInput(sid, initialPrompt);
          }
        },
        (error: unknown) => {
          settleResponseReadiness(sid, false);
          responseReadinessBySessionIdRef.current.delete(sid);
          // Keep the failed tab's diagnostic without registering a backend session
          // or changing selection. sessionError ignores an already-closed session.
          dispatch(
            sessionError({
              sessionId: sid,
              message: formatError(error, "start AI session"),
              quiet: false,
            }),
          );
        },
      );
      return sid;
    },
    [
      defaultPiModel,
      defaultPiThinkingLevel,
      dispatch,
      generateDefaultSessionName,
      settleResponseReadiness,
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

      setPiTabs(remainingLocalTabs);
      setInputDraftForSession(sessionId, "");
      clearQuestionnaireDraftsForSession(sessionId);
      setActivePiSessionId((prev) => {
        const currentActiveSessionId = prev ?? effectiveActivePiSessionId;
        if (currentActiveSessionId !== sessionId) return prev;
        return nextActiveTab?.sessionId ?? null;
      });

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
      settleResponseReadiness(sessionId, false);
      responseReadinessBySessionIdRef.current.delete(sessionId);

      await piRpcCloseSession(sessionId);
    },
    [
      dispatch,
      displayedPiTabs,
      effectiveActivePiSessionId,
      piTabs,
      setInputDraftForSession,
      clearQuestionnaireDraftsForSession,
      settleResponseReadiness,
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
} from "../components/PiSessionShellPresentation";
