import { isRecoveredSession } from "../app/recoveryIdentity";
import { flushSessionTiming } from "../features/session-interaction/state/piTimingPersistence";
import { closeSession, type LaunchLifetime } from "../features/session-launch/application/index";
import {
  generateDefaultSessionName,
  useOpenPiSession,
  useRenamePiSession,
} from "../features/session-launch/hooks/usePiSessionShellActions";
import { useSessionShellLifetime } from "../features/session-launch/hooks/useSessionShellLifetime";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userLiveSessionChanged,
  piRpcSessionUnregistered,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { diffRecordsClearedForSession } from "../store/slices/diffRecordsSlice";
import { selectPiStatuses } from "../features/session-interaction/state/piRpcSelectors";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import { cockpitRailPanelSet, userCockpitShown } from "../store/slices/uiPrefsSlice";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import { piRpcCloseSession } from "../services/piRpc";
import {
  sessionDisconnected,
  sessionRemoved,
} from "../features/session-interaction/state/piRpcSlice";
import { usePiSessionShellBridge } from "../features/session-launch/hooks/usePiSessionShellBridge";
import { isGuidedCreateTaskSessionReference } from "../lib/piSessionTaskAssociation";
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
  movePiSessionId,
  reconcilePiSessionOrder,
  planPiSessionClose,
  type PiSessionInsertionEdge,
  shouldAutoFocusRegisteredPiSession,
  type PiSessionTabInfo,
} from "../features/session-launch/domain/shellModel";
import { PiSessionHarnessStack } from "../features/session-launch/ui/PiSessionShellPresentation";
import {
  isEmptyQuestionnaireDraft,
  type QuestionnaireDraft,
  type QuestionnaireDraftsByInstance,
} from "../features/session-interaction/domain/questionnaire";

// Keep catalog consumers out of the provider's shared presentation-callback
// scope. Even callbacks that never read a catalog can retain that environment.
function useTaskProgressByPath(workspaceSummary: RootState["workspace"]["summary"]) {
  return useMemo(
    () =>
      new Map(
        workspaceSummary?.epics.flatMap((epic) =>
          epic.tasks.map((task) => [task.path, task.progressPercent] as const),
        ) ?? [],
      ),
    [workspaceSummary],
  );
}

function useShellContextValue({
  tabs,
  activePiSessionId,
  effectiveActivePiSessionId,
  activeTab,
  piFocusCounter,
  workspaceRoot,
  openPiSession,
  selectPiSession,
  reorderPiSession,
  renamePiSession,
  closePiSession,
  registerHarnessHost,
}: Omit<PiSessionShellContextValue, "focusCounter" | "canOpenPiSession"> & {
  piFocusCounter: number;
  workspaceRoot: string | null;
}) {
  return useMemo<PiSessionShellContextValue>(
    () => ({
      tabs,
      activePiSessionId,
      effectiveActivePiSessionId,
      activeTab,
      focusCounter: piFocusCounter,
      canOpenPiSession: Boolean(workspaceRoot),
      openPiSession,
      selectPiSession,
      reorderPiSession,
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
      reorderPiSession,
      renamePiSession,
      closePiSession,
      registerHarnessHost,
    ],
  );
}

export function PiSessionShellProvider({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const workspaceRoot = workspaceSummary?.root ?? null;
  const taskProgressByPath = useTaskProgressByPath(workspaceSummary);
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

  const mergedPiTabs = useMemo(
    () => mergePiSessionTabs(registeredPiTabs, piTabs),
    [piTabs, registeredPiTabs],
  );
  const [piTabOrder, setPiTabOrder] = useState<string[]>([]);
  const currentIds = useMemo(() => mergedPiTabs.map((tab) => tab.sessionId), [mergedPiTabs]);
  const reconciledOrder = reconcilePiSessionOrder(piTabOrder, currentIds);
  // Remember arrivals/removals before the next paint, including before the first
  // manual move. Registration must not reclassify a pending row to the top.
  if (reconciledOrder !== piTabOrder) setPiTabOrder(reconciledOrder);
  const displayedPiTabs = useMemo(() => {
    const byId = new Map(mergedPiTabs.map((tab) => [tab.sessionId, tab]));
    return reconciledOrder.map((id) => byId.get(id)!);
  }, [mergedPiTabs, reconciledOrder]);
  const reorderPiSession = useCallback(
    (movedId: string, targetId: string, edge: PiSessionInsertionEdge) => {
      setPiTabOrder((order) =>
        movePiSessionId(reconcilePiSessionOrder(order, currentIds), movedId, targetId, edge),
      );
    },
    [currentIds],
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
    if (!liveRegisteredPiTab || isRecoveredSession(liveRegisteredPiTab.sessionId)) return;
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

  const renamePiSession = useRenamePiSession(dispatch, registeredPiTabs, setPiTabs);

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

  const openPiSession = useOpenPiSession({
    dispatch,
    workspaceSummary,
    defaultPiModel,
    defaultPiThinkingLevel,
    setPiTabs,
    setActivePiSessionId,
    setPiFocusCounter,
    responseReadinessBySessionIdRef,
  });

  useSessionShellLifetime(workspaceSummary, renamePiSession, openPiSession);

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
      // openPiSession; card-dot navigation opts in with showSession.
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
        preserveTiming: () => flushSessionTiming(sessionId),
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

  usePiSessionShellBridge({ closePiSession, effectiveActivePiSessionId, openPiSession });

  const registerHarnessHost = useCallback((node: HTMLDivElement | null) => {
    setHarnessHost(node);
  }, []);

  const contextValue = useShellContextValue({
    tabs,
    activePiSessionId,
    effectiveActivePiSessionId,
    activeTab,
    piFocusCounter,
    workspaceRoot,
    openPiSession,
    selectPiSession,
    reorderPiSession,
    renamePiSession,
    closePiSession,
    registerHarnessHost,
  });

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
              isRecoveredSession={isRecoveredSession}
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
