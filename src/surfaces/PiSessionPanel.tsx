import { isRecoveredSession } from "../app/recoveryIdentity";
import { flushSessionTiming } from "../features/session-interaction/state/piTimingPersistence";
import { closeSession, type LaunchLifetime } from "../features/session-launch/application/index";
import {
  generateDefaultSessionName,
  useOpenPiSession,
  useRenamePiSession,
} from "../features/session-launch/hooks/usePiSessionShellActions";
import { useSessionShellLifetime } from "../features/session-launch/hooks/useSessionShellLifetime";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { createSelector } from "@reduxjs/toolkit";
import { shallowEqual } from "react-redux";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import type { RootState } from "../store/store";
import {
  userLiveSessionChanged,
  userPendingPiSessionSelected,
  piRpcSessionUnregistered,
  harnessSessionEnded,
} from "../store/slices/harnessSlice";
import { sessionRemoved as cockpitSessionRemoved } from "../store/slices/sessionsSlice";
import { selectPiDisplayStatuses } from "../features/session-interaction/state/piRpcSelectors";
import { selectLivePiRpcSessionId } from "../store/selectors/harnessSelectors";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import { cockpitRailPanelSet, userCockpitShown } from "../store/slices/uiPrefsSlice";
import {
  userNavigated,
  userSessionCockpitActivated,
  userTabActivated,
} from "../features/editor/state/tabsSlice";
import { piRpcCloseSession } from "../services/piRpc";
import {
  sessionDisconnected,
  sessionRemoved,
} from "../features/session-interaction/state/piRpcSlice";
import { usePiSessionShellBridge } from "../features/session-launch/hooks/usePiSessionShellBridge";
import { isGuidedCreateTaskSessionReference } from "../features/session-launch/model/piSessionTaskAssociation";
import { renameOperatorSession } from "../features/session-launch/adapters/sessionNaming";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import {
  ActivePiSessionContext,
  PiSessionShellContext,
  PiSessionSelectionContext,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import {
  buildPiSessionTabViews,
  findLiveRegisteredPiTab,
  mergePiSessionTabs,
  reconcilePiSessionPlacement,
  planPiSessionClose,
  type PiSessionPlacementState,
  shouldAutoFocusRegisteredPiSession,
  type PiSessionTabInfo,
} from "../features/session-launch/domain/shellModel";
import { PiSessionHarnessStack } from "../features/session-launch/ui/PiSessionShellPresentation";
import { useSyncPinnedSessionDetails } from "../features/session-launch/hooks/usePinnedSessions";
import {
  isEmptyQuestionnaireDraft,
  type QuestionnaireDraft,
  type QuestionnaireDraftsByInstance,
} from "../features/session-interaction/domain/questionnaire";

const selectSessionPaths = createSelector(
  [(state: RootState) => state.piRpc.sessions],
  (sessions) =>
    Object.fromEntries(
      Object.entries(sessions).map(([id, session]) => [id, session.activeSessionPath ?? null]),
    ),
  { memoizeOptions: { resultEqualityCheck: shallowEqual } },
);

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

function useEpicSlugsById(workspaceSummary: RootState["workspace"]["summary"]) {
  return useMemo(
    () => new Map(workspaceSummary?.epics.map((epic) => [epic.id, epic.slug]) ?? []),
    [workspaceSummary],
  );
}

function useSessionIdentityCatalog(workspaceSummary: RootState["workspace"]["summary"]) {
  return useMemo(
    () => ({
      tasks: new Map(
        workspaceSummary?.epics.flatMap((epic) =>
          epic.tasks.map((task) => [task.path, { epicId: epic.id, taskId: task.id }] as const),
        ) ?? [],
      ),
      epicIds: new Set(workspaceSummary?.epics.map((epic) => epic.id) ?? []),
    }),
    [workspaceSummary],
  );
}

function selectActivePiSession(state: RootState) {
  return state.harness.pendingPiRpcSessionId ?? selectLivePiRpcSessionId(state);
}

function useShellContextValue({
  tabs,
  epicSlugsById,
  canOpenPiSession,
  openPiSession,
  selectPiSession,
  setSessionListInteraction,
  renamePiSession,
  closePiSession,
  registerHarnessHost,
}: PiSessionShellContextValue) {
  return useMemo<PiSessionShellContextValue>(
    () => ({
      tabs,
      epicSlugsById,
      canOpenPiSession,
      openPiSession,
      selectPiSession,
      setSessionListInteraction,
      renamePiSession,
      closePiSession,
      registerHarnessHost,
    }),
    [
      tabs,
      epicSlugsById,
      canOpenPiSession,
      openPiSession,
      selectPiSession,
      setSessionListInteraction,
      renamePiSession,
      closePiSession,
      registerHarnessHost,
    ],
  );
}

export function PiSessionShellProvider({ children }: { children: ReactNode }) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const workspaceSummary = useAppSelector((s: RootState) => s.workspace.summary);
  const workspaceRoot = workspaceSummary?.root ?? null;
  const taskProgressByPath = useTaskProgressByPath(workspaceSummary);
  const epicSlugsById = useEpicSlugsById(workspaceSummary);
  const cockpitSessionsById = useAppSelector((s: RootState) => s.sessions.byId);
  const defaultPiModel = useAppSelector((s: RootState) => s.uiPrefs.defaultPiModel ?? null);
  const defaultPiThinkingLevel = useAppSelector(
    (s: RootState) => s.uiPrefs.defaultPiThinkingLevel ?? null,
  );
  const piStatuses = useAppSelector(selectPiDisplayStatuses);
  const rpcSessionPaths = useAppSelector(selectSessionPaths);
  const registeredCockpitSessionIds = useAppSelector((s: RootState) => s.harness.piRpcSessionIds);
  const rpcSessionIdByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionIdByCockpitId,
  );
  const piSessionLabelByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionLabelByCockpitId ?? {},
  );
  const piSessionLaunchIdentityByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionLaunchIdentityByCockpitId,
  );
  const piSessionContextByCockpitId = useAppSelector(
    (s: RootState) => s.harness.piRpcSessionContextByCockpitId ?? {},
  );
  const liveCockpitSessionId = useAppSelector((s: RootState) => s.harness.liveCockpitSessionId);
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
                launchIdentity: piSessionLaunchIdentityByCockpitId?.[cockpitSessionId],
                context: piSessionContextByCockpitId[cockpitSessionId] ?? null,
              },
            ]
          : [];
      }),
    [
      registeredCockpitSessionIds,
      rpcSessionIdByCockpitId,
      piSessionLabelByCockpitId,
      piSessionLaunchIdentityByCockpitId,
      piSessionContextByCockpitId,
    ],
  );

  const [piTabs, setPiTabs] = useState<PiSessionTabInfo[]>([]);
  const effectiveActivePiSessionId = useAppSelector(selectActivePiSession);
  const [inputDraftsBySessionId, setInputDraftsBySessionId] = useState<Record<string, string>>({});
  const [questionnaireDraftsBySessionId, setQuestionnaireDraftsBySessionId] = useState<
    Record<string, QuestionnaireDraftsByInstance>
  >({});
  const [piFocusCounter, setPiFocusCounter] = useState(0);
  const [harnessHost, setHarnessHost] = useState<HTMLDivElement | null>(null);
  const [fallbackHarnessHost, setFallbackHarnessHost] = useState<HTMLDivElement | null>(null);
  const [portalContainer] = useState(() => {
    const container = document.createElement("div");
    container.className = "pi-session-portal-container";
    return container;
  });
  const autoFocusedRegisteredSessionRef = useRef<string | null>(null);
  const responseReadinessBySessionIdRef = useRef(new Map<string, LaunchLifetime>());

  const markResponseReady = useCallback((sessionId: string) => {
    responseReadinessBySessionIdRef.current.get(sessionId)?.ready();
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
  const identityCatalog = useSessionIdentityCatalog(workspaceSummary);
  const [placementControl, setPlacementControl] = useState({ held: false, release: 0 });
  const setSessionListInteraction = useCallback((held: boolean, safeRelease = false) => {
    setPlacementControl((previous) =>
      previous.held === held && !safeRelease
        ? previous
        : { held, release: previous.release + Number(safeRelease) },
    );
  }, []);
  const [placement, setPlacement] = useState<PiSessionPlacementState>({
    rows: [],
    removalHold: false,
    pending: false,
    release: 0,
  });
  const nextPlacement = reconcilePiSessionPlacement(
    placement,
    mergedPiTabs,
    {
      ...identityCatalog,
      workspaceRoot,
      rpcSessionPaths,
      sessionsById: cockpitSessionsById,
      contextByCockpitId: piSessionContextByCockpitId,
    },
    placementControl.held,
    placementControl.release,
  );
  if (nextPlacement !== placement) setPlacement(nextPlacement);
  const placementRows = nextPlacement.rows;
  const displayedPiTabs = useMemo(() => {
    const byId = new Map(mergedPiTabs.map((tab) => [tab.sessionId, tab]));
    return placementRows.map((row) => ({
      ...byId.get(row.sessionId)!,
      groupId: row.identity.epicId,
      displayRole: row.identity.role,
    }));
  }, [mergedPiTabs, placementRows]);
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
  const tabs = useMemo(
    () =>
      buildPiSessionTabViews(displayedPiTabs, piStatuses, {
        byTaskPath: taskProgressByPath,
        creationSessionIds,
        sessionsById: cockpitSessionsById,
        contextByCockpitId: piSessionContextByCockpitId,
      }),
    [
      displayedPiTabs,
      piStatuses,
      taskProgressByPath,
      creationSessionIds,
      cockpitSessionsById,
      piSessionContextByCockpitId,
    ],
  );
  const currentTabs = useRef({ local: piTabs, displayed: displayedPiTabs });
  useLayoutEffect(() => {
    currentTabs.current = { local: piTabs, displayed: displayedPiTabs };
  }, [piTabs, displayedPiTabs]);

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
    const registrationKey = `${liveRegisteredPiTab.cockpitSessionId}:${liveRegisteredPiTab.sessionId}`;
    if (autoFocusedRegisteredSessionRef.current === registrationKey) return;

    autoFocusedRegisteredSessionRef.current = registrationKey;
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
    setPiFocusCounter,
    responseReadinessBySessionIdRef,
  });

  useSessionShellLifetime(workspaceSummary, renamePiSession, openPiSession);
  useSyncPinnedSessionDetails(workspaceRoot, tabs, rpcSessionPaths);

  const selectPiSession = useCallback(
    (sessionId: string, options?: { showSession?: boolean }) => {
      const tab = currentTabs.current.displayed.find((t) => t.sessionId === sessionId);
      if (!tab) return;
      const state = store.getState();
      const alreadySelected =
        selectActivePiSession(state) === sessionId &&
        state.tabs.activeTabId === LIVE_COCKPIT_TAB_ID;
      dispatch(
        tab.cockpitSessionId === null
          ? userPendingPiSessionSelected(sessionId)
          : userLiveSessionChanged(tab.cockpitSessionId),
      );
      const cockpitVisible = selectCockpitVisible(state);
      if (options?.showSession || !cockpitVisible) {
        dispatch(cockpitRailPanelSet("session"));
      }
      if (!cockpitVisible) dispatch(userCockpitShown());
      dispatch(
        alreadySelected ? userSessionCockpitActivated() : userTabActivated(LIVE_COCKPIT_TAB_ID),
      );
      setPiFocusCounter((c) => c + 1);
    },
    [dispatch, store],
  );

  const closePiSession = useCallback(
    async (sessionId: string) => {
      const { closingTab, remainingLocalTabs, wasActive, nextActiveTab } = planPiSessionClose(
        sessionId,
        currentTabs.current.local,
        currentTabs.current.displayed,
        selectActivePiSession(store.getState()),
      );
      if (!closingTab) return;
      const closingCockpitSessionId = closingTab.cockpitSessionId;

      await closeSession(responseReadinessBySessionIdRef.current.get(sessionId), {
        preserveTiming: () => flushSessionTiming(sessionId),
        clearPresentation: () => {
          setPiTabs(remainingLocalTabs);
          setInputDraftForSession(sessionId, "");
          clearQuestionnaireDraftsForSession(sessionId);
          if (wasActive) {
            dispatch(userNavigated());
            dispatch(
              nextActiveTab?.cockpitSessionId === null
                ? userPendingPiSessionSelected(nextActiveTab.sessionId)
                : userLiveSessionChanged(nextActiveTab?.cockpitSessionId ?? null),
            );
          }
        },
        clearFacts: () => {
          if (closingCockpitSessionId !== null && closingCockpitSessionId !== undefined) {
            dispatch(harnessSessionEnded({ sessionId: closingCockpitSessionId }));
            dispatch(cockpitSessionRemoved(closingCockpitSessionId));
            dispatch(piRpcSessionUnregistered(closingCockpitSessionId));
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
    [dispatch, store, setInputDraftForSession, clearQuestionnaireDraftsForSession],
  );

  usePiSessionShellBridge({ closePiSession, effectiveActivePiSessionId, openPiSession });

  const registerHarnessHost = useCallback((node: HTMLDivElement | null) => {
    setHarnessHost(node);
  }, []);

  const contextValue = useShellContextValue({
    tabs,
    epicSlugsById,
    canOpenPiSession: Boolean(workspaceRoot),
    openPiSession,
    selectPiSession,
    setSessionListInteraction,
    renamePiSession,
    closePiSession,
    registerHarnessHost,
  });

  useLayoutEffect(() => {
    const host = harnessHost ?? fallbackHarnessHost;
    if (!host) return;
    host.appendChild(portalContainer);
    return () => portalContainer.remove();
  }, [harnessHost, fallbackHarnessHost, portalContainer]);

  return (
    <PiSessionShellContext.Provider value={contextValue}>
      <PiSessionSelectionContext.Provider value={selectPiSession}>
        <ActivePiSessionContext.Provider value={effectiveActivePiSessionId}>
          {children}
        </ActivePiSessionContext.Provider>
      </PiSessionSelectionContext.Provider>
      <div
        ref={setFallbackHarnessHost}
        className="pi-session-hidden-runtime-host"
        aria-hidden="true"
      />
      {fallbackHarnessHost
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
              onResponseListenerReady={markResponseReady}
            />,
            portalContainer,
          )
        : null}
    </PiSessionShellContext.Provider>
  );
}

export {
  PiSessionHarnessDock,
  PiSessionsSidebarPane,
} from "../features/session-launch/ui/PiSessionShellPresentation";
