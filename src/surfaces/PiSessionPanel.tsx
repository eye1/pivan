import { isRecoveredSession } from "../app/recoveryIdentity";
import { flushSessionTiming } from "../features/session-interaction/state/piTimingPersistence";
import type { LaunchLifetime } from "../features/session-launch/application/index";
import {
  closeShellSession,
  selectActivePiSession,
  selectShellSession,
} from "../features/session-launch/state/sessionShellActions";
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
import { selectAiSessionDefaults } from "../store/selectors/uiPrefsSelectors";
import { selectPiDisplayStatuses } from "../features/session-interaction/state/piRpcSelectors";
import { piRpcCloseSession } from "../services/piRpc";
import { piRpcReplyToCloseRequest } from "../services/piRpcCloseRequests";
import {
  useRequestedPiClose,
  type RequestedPiClose,
} from "../features/session-launch/hooks/useRequestedPiClose";
import { usePiSessionShellBridge } from "../features/session-launch/hooks/usePiSessionShellBridge";
import { useSessionEpicAttach } from "../features/session-launch/hooks/useSessionEpicAttach";
import { isGuidedCreateTaskSessionReference } from "../features/session-launch/model/piSessionTaskAssociation";
import { renameOperatorSession } from "../features/session-launch/adapters/sessionNaming";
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
  type PiSessionPlacementState,
  shouldAutoFocusRegisteredPiSession,
  type PiSessionTabInfo,
} from "../features/session-launch/domain/shellModel";
import { PiSessionHarnessStack } from "../features/session-launch/ui/PiSessionShellPresentation";
import { useSyncPinnedSessionDetails } from "../features/session-launch/hooks/usePinnedSessions";
import { SessionTreeDisclosureProvider } from "../features/session-launch/ui/SessionTreeRows";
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

const selectForkGroupingSourcePaths = createSelector(
  [(state: RootState) => state.piRpc.sessions],
  (sessions) =>
    Object.fromEntries(
      Object.entries(sessions).map(([id, session]) => [id, session.forkedFromSessionFile]),
    ),
  { memoizeOptions: { resultEqualityCheck: shallowEqual } },
);

const retainingScrollSelector = "[data-session-retain-scroll]";
const hiddenScrollerAncestor = '[hidden], [aria-hidden="true"], details:not([open])';

function useHarnessPlacement(
  portal: HTMLDivElement,
  dock: HTMLDivElement | null,
  parkingHost: HTMLDivElement | null,
) {
  const offsets = useRef(new WeakMap<HTMLElement, { top: number; left: number }>());

  useLayoutEffect(() => {
    if (!dock) {
      parkingHost?.appendChild(portal);
      return;
    }

    const savedOffsets = offsets.current;
    dock.appendChild(portal);
    const restore = () => {
      if (dock.closest("[hidden]")) return false;
      for (const scroller of portal.querySelectorAll<HTMLElement>(retainingScrollSelector)) {
        const saved = savedOffsets.get(scroller);
        if (!saved || scroller.closest(hiddenScrollerAncestor)) continue;
        scroller.scrollTop = saved.top;
        scroller.scrollLeft = saved.left;
      }
      return true;
    };
    let observer: ResizeObserver | undefined;
    if (!restore() && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        if (restore()) observer?.disconnect();
      });
      observer.observe(dock);
    }

    const remember = ({ target }: Event) => {
      if (!(target instanceof HTMLElement) || !target.matches(retainingScrollSelector)) return;
      if (target.closest(hiddenScrollerAncestor)) return;
      savedOffsets.set(target, { top: target.scrollTop, left: target.scrollLeft });
    };
    dock.addEventListener("scroll", remember, true);
    return () => {
      dock.removeEventListener("scroll", remember, true);
      observer?.disconnect();
    };
  }, [dock, parkingHost, portal]);
}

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

function useFirstReopenedAtByTaskPath(workspaceSummary: RootState["workspace"]["summary"]) {
  return useMemo(
    () =>
      new Map(
        workspaceSummary?.epics.flatMap((epic) =>
          epic.tasks.flatMap((task) => {
            const firstReopen = task.kanban?.transitions?.find(
              ({ fromLane, toLane }) => fromLane === "Done" && toLane === "Coding",
            );
            return firstReopen?.at ? [[task.path, firstReopen.at] as const] : [];
          }),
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
  const firstReopenedAtByTaskPath = useFirstReopenedAtByTaskPath(workspaceSummary);
  const epicSlugsById = useEpicSlugsById(workspaceSummary);
  const cockpitSessionsById = useAppSelector((s: RootState) => s.sessions.byId);
  const aiSessionDefaults = useAppSelector(selectAiSessionDefaults);
  const piStatuses = useAppSelector(selectPiDisplayStatuses);
  const rpcSessionPaths = useAppSelector(selectSessionPaths);
  const forkGroupingSourcePaths = useAppSelector(selectForkGroupingSourcePaths);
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
  const [latestRequest, setLatestRequest] = useState({ sessionId: "", count: 0 });
  const showLatest = useCallback((sessionId: string) => {
    setLatestRequest(({ count }) => ({ sessionId, count: count + 1 }));
  }, []);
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
  const [placementHeld, setSessionListInteraction] = useState(false);
  const [placement, setPlacement] = useState<PiSessionPlacementState>({ rows: [], pending: false });
  const nextPlacement = reconcilePiSessionPlacement(
    placement,
    mergedPiTabs,
    {
      ...identityCatalog,
      workspaceRoot,
      rpcSessionPaths,
      forkGroupingSourcePaths,
      sessionsById: cockpitSessionsById,
      contextByCockpitId: piSessionContextByCockpitId,
    },
    placementHeld,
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
        firstReopenedAtByTaskPath,
        workspaceRoot,
        rpcSessionPaths,
        creationSessionIds,
        sessionsById: cockpitSessionsById,
        contextByCockpitId: piSessionContextByCockpitId,
      }),
    [
      displayedPiTabs,
      piStatuses,
      taskProgressByPath,
      firstReopenedAtByTaskPath,
      workspaceRoot,
      rpcSessionPaths,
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
    aiSessionDefaults,
    setPiTabs,
    setPiFocusCounter,
    responseReadinessBySessionIdRef,
  });

  useSessionShellLifetime(workspaceSummary, renamePiSession, openPiSession);
  useSessionEpicAttach(setPiTabs);
  useSyncPinnedSessionDetails(workspaceRoot, tabs, rpcSessionPaths);

  const selectPiSession = useCallback<PiSessionShellContextValue["selectPiSession"]>(
    (sessionId, options) => {
      selectShellSession(
        store,
        currentTabs.current.displayed,
        sessionId,
        Boolean(options?.showSession),
        () => setPiFocusCounter((c) => c + 1),
      );
    },
    [store],
  );

  const closePiSession = useCallback(
    async (sessionId: string, request?: RequestedPiClose) => {
      if (request) {
        if (!currentTabs.current.displayed.some((tab) => tab.sessionId === sessionId)) return;
        const hasInput = () => {
          const session = store.getState().piRpc.sessions[sessionId];
          return (
            request.hasComposerInput() ||
            Boolean(
              session?.queuedInput ||
              session?.queuedInputReturn ||
              session?.activeQuestion ||
              session?.pendingInputId,
            )
          );
        };
        const hadInput = hasInput();
        if (!hadInput) await flushSessionTiming(sessionId);
        if (!(await piRpcReplyToCloseRequest(request, () => hadInput || hasInput()))) return;
      }
      await closeShellSession(
        store,
        currentTabs.current,
        sessionId,
        responseReadinessBySessionIdRef.current.get(sessionId),
        {
          preserveTiming: () => (request ? Promise.resolve() : flushSessionTiming(sessionId)),
          retainSelection: Boolean(request),
          fallbackSessionId: request?.fallbackSessionId,
          showLatest,
          clearPresentation: (remainingLocalTabs) => {
            setPiTabs(remainingLocalTabs);
            if (!request?.hasComposerInput()) {
              setInputDraftForSession(sessionId, "");
              clearQuestionnaireDraftsForSession(sessionId);
            }
          },
          closeNative: async () => {
            responseReadinessBySessionIdRef.current.delete(sessionId);
            if (!request) await piRpcCloseSession(sessionId);
          },
        },
      );
    },
    [store, setInputDraftForSession, clearQuestionnaireDraftsForSession, showLatest],
  );
  const registerCloseInputCheck = useRequestedPiClose((request) =>
    closePiSession(request.sessionId, request),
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

  useHarnessPlacement(portalContainer, harnessHost, fallbackHarnessHost);

  return (
    <PiSessionShellContext.Provider value={contextValue}>
      <PiSessionSelectionContext.Provider value={selectPiSession}>
        <ActivePiSessionContext.Provider value={effectiveActivePiSessionId}>
          <SessionTreeDisclosureProvider held={placementHeld}>
            {children}
          </SessionTreeDisclosureProvider>
        </ActivePiSessionContext.Provider>
      </PiSessionSelectionContext.Provider>
      <div ref={setFallbackHarnessHost} className="pi-session-hidden-runtime-host" hidden />
      {fallbackHarnessHost
        ? createPortal(
            <PiSessionHarnessStack
              isRecoveredSession={isRecoveredSession}
              copyAssistantReply={harnessHost !== null}
              transcriptDocked={harnessHost !== null}
              tabs={tabs}
              effectiveActivePiSessionId={effectiveActivePiSessionId}
              focusCounter={piFocusCounter}
              latestRequest={latestRequest}
              renamePiSession={renamePiSession}
              commandRenamePiSession={commandRenamePiSession}
              generateDefaultSessionName={generateDefaultSessionName}
              inputDraftsBySessionId={inputDraftsBySessionId}
              setInputDraftForSession={setInputDraftForSession}
              registerCloseInputCheck={registerCloseInputCheck}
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
