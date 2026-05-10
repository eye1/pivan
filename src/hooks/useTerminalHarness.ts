import { useCallback, useEffect, useRef, useMemo } from "react";
import { listen } from "@tauri-apps/api/event";
import { planHarnessEvent } from "../harness/planner";
import { findTaskForPath } from "../parsers";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../services/workspace";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import {
  agentBusy,
  agentIdle,
  agentAwaitingInput,
  fileEditing,
  fileEdited,
  taskActivated,
  sessionEnded,
  activeSessionChanged,
  liveSessionChanged,
} from "../store/slices/harnessSlice";
import {
  selectSessionStatuses,
  selectActiveTerminalSessionId,
  selectLiveTerminalSessionId,
  selectEditingNowPath,
  selectTurns,
} from "../store/selectors/harnessSelectors";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { selectSessionsById } from "../store/selectors/sessionsSelectors";
import {
  LIVE_COCKPIT_TAB_ID,
  type HarnessGuiEvent,
  type LiveCockpitTab,
  type OpenTab,
  type TaskSummary,
  type WorkspaceSummary,
} from "../types";

type UseTerminalHarnessParams = {
  workspace: WorkspaceSummary | null;
  openTabs: OpenTab[];
  activeTabId: string | null;
  refreshWorkspaceSummary: () => Promise<WorkspaceSummary | null>;
  openTaskCockpitForTask: (task: TaskSummary | null, shouldActivate?: boolean) => Promise<void>;
  setSelectedEpicId: React.Dispatch<React.SetStateAction<string | null>>;
  setSelectedTaskPath: React.Dispatch<React.SetStateAction<string | null>>;
  setBrowsedTaskPath: React.Dispatch<React.SetStateAction<string | null>>;
  setSidebarView: React.Dispatch<React.SetStateAction<"project" | "tasks" | "diff">>;
  setOpenTabs: React.Dispatch<React.SetStateAction<OpenTab[]>>;
  onFileActivity?: () => void;
};

/**
 * Terminal harness hook — harness state lives in Redux (harnessSlice).
 * Session-level side effects (workspace refresh, cockpit navigation, file
 * refresh) still handled here until later phases migrate them into thunks.
 */
export function useTerminalHarness({
  workspace,
  openTabs,
  activeTabId,
  refreshWorkspaceSummary,
  openTaskCockpitForTask,
  setSelectedEpicId,
  setSelectedTaskPath,
  setBrowsedTaskPath,
  setSidebarView,
  setOpenTabs,
  onFileActivity,
}: UseTerminalHarnessParams) {
  const dispatch = useAppDispatch();

  // ---- Redux state ----
  const activeTerminalSessionId = useAppSelector(selectActiveTerminalSessionId);
  const liveTerminalSessionId = useAppSelector(selectLiveTerminalSessionId);
  const sessionStatuses = useAppSelector(selectSessionStatuses);
  // Stabilize reference: TerminalPanel re-renders when status actually changes,
  // not on every harness state update (e.g. workspace directory loads).
  // Without this, frequent re-renders can trigger the xterm 0×0 container bug.
  const stableSessionStatuses = useMemo(() => sessionStatuses, [
    // eslint-disable-next-line react-hooks/exhaustive-deps
    JSON.stringify(sessionStatuses),
  ]);
  const editingNowPath = useAppSelector(selectEditingNowPath);
  const turns = useAppSelector(selectTurns);
  const sessionsById = useAppSelector(selectSessionsById);

  // ---- Refs to avoid stale closures in the Tauri listener (one-time subscription) ----
  const harnessEventHandlerRef = useRef<(event: HarnessGuiEvent) => Promise<void>>(async () => {});

  // ---- Setters via dispatch ----
  const setActiveSessionId = useCallback(
    (sid: number | null) => dispatch(activeSessionChanged(sid)),
    [dispatch],
  );
  const setLiveSessionId = useCallback(
    (sid: number | null) => dispatch(liveSessionChanged(sid)),
    [dispatch],
  );

  // ---- Task selection sync ----
  async function syncTaskSelectionForTerminalSession(
    sessionId: number | null,
    workspaceSnapshot?: WorkspaceSummary | null,
    rememberedTaskPathOverride?: string | null,
  ) {
    if (sessionId === null) {
      setSelectedTaskPath(null);
      setBrowsedTaskPath(null);
      if (openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID)) {
        await openTaskCockpitForTask(null, activeTabId === LIVE_COCKPIT_TAB_ID);
      }
      return;
    }

    const rememberedTaskPath = rememberedTaskPathOverride !== undefined
      ? rememberedTaskPathOverride
      : (sessionsById[sessionId]?.taskPath ?? null);
    if (!rememberedTaskPath) {
      setSelectedTaskPath(null);
      setBrowsedTaskPath(null);
      if (openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID)) {
        await openTaskCockpitForTask(null, activeTabId === LIVE_COCKPIT_TAB_ID);
      }
      return;
    }

    let nextWorkspace = workspaceSnapshot ?? workspace;
    if (!nextWorkspace) {
      nextWorkspace = await refreshWorkspaceSummary();
      if (!nextWorkspace) return;
    }

    const taskMatch = findTaskForPath(nextWorkspace, rememberedTaskPath);
    if (!taskMatch) {
      setSelectedTaskPath(null);
      setBrowsedTaskPath(null);
      return;
    }

    setSelectedEpicId(taskMatch.epic.id);
    setSelectedTaskPath(taskMatch.task.path);
    setBrowsedTaskPath(taskMatch.task.path);
    setSidebarView("tasks");

    if (openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID)) {
      await openTaskCockpitForTask(taskMatch.task, activeTabId === LIVE_COCKPIT_TAB_ID);
    }
  }

  async function rememberTerminalSessionTask(
    sessionId: number,
    taskPath: string | null,
    workspaceSnapshot?: WorkspaceSummary | null,
    syncSelection = true,
  ) {
    dispatch(taskRemembered({ sessionId, taskPath }));
    if (syncSelection && liveTerminalSessionId === sessionId) {
      await syncTaskSelectionForTerminalSession(sessionId, workspaceSnapshot, taskPath);
    }
  }

  async function refreshTouchedFiles(filePaths: string[]) {
    const touchedSet = new Set(filePaths);
    const touchedOpenTabs = openTabs.filter((tab) => touchedSet.has(tab.path));
    const touchedCockpitTabs = openTabs.filter(
      (tab): tab is LiveCockpitTab =>
        tab.kind === "live-cockpit" &&
        ((tab.cockpitChecklistPath != null && touchedSet.has(tab.cockpitChecklistPath)) ||
          (tab.cockpitTracePath != null && touchedSet.has(tab.cockpitTracePath))),
    );

    const refreshed = await Promise.all(
      touchedOpenTabs.map(async (tab) => {
        if (tab.isImage) return { ...tab, imageUrl: await readWorkspaceAssetDataUrl(tab.path) };
        if (!tab.isReadOnly && tab.isDirty) return tab;
        try {
          const content = await readWorkspaceFile(tab.path);
          return { ...tab, content, savedContent: content, isDirty: false };
        } catch {
          return tab;
        }
      }),
    );

    const refreshedCockpits = await Promise.all(
      touchedCockpitTabs.map(async (tab) => {
        try {
          const checklistContent = tab.cockpitChecklistPath
            ? await readWorkspaceFile(tab.cockpitChecklistPath)
            : tab.cockpitChecklistContent ?? "";
          const traceContent = tab.cockpitTracePath ? await readWorkspaceFile(tab.cockpitTracePath).catch(() => null) : null;
          return { ...tab, cockpitChecklistContent: checklistContent, cockpitTraceContent: traceContent };
        } catch {
          return tab;
        }
      }),
    );

    if (refreshed.length === 0 && refreshedCockpits.length === 0) return;
    const refreshedById = new Map([...refreshed, ...refreshedCockpits].map((tab) => [tab.id, tab]));
    setOpenTabs((current) => current.map((tab) => refreshedById.get(tab.id) ?? tab));
  }

  async function handleHarnessEvent(event: HarnessGuiEvent) {
    const now = Date.now();
    const plan = planHarnessEvent(event, liveTerminalSessionId);

    // Phase 1 — apply pre-route actions via Redux dispatch
    for (const action of plan.preRouteActions) {
      const sid = action.sessionId;
      switch (action.kind) {
        case "agent-busy":
          dispatch(agentBusy({ sessionId: sid, now, note: action.note }));
          break;
        case "agent-idle":
          dispatch(agentIdle({ sessionId: sid, now }));
          break;
        case "agent-awaiting-input":
          dispatch(agentAwaitingInput({ sessionId: sid }));
          break;
      }
    }
    if (plan.preRouteActions.length > 0) return;

    // Phase 2 — dispatch by route
    const eventSessionId = plan.eventSessionId;

    if (plan.route === "skip") return;

    if (plan.route === "session-ended") {
      const sid = eventSessionId!;
      dispatch(sessionEnded({ sessionId: sid }));
      await rememberTerminalSessionTask(sid, null, null, sid === liveTerminalSessionId);
      return;
    }

    if (plan.route === "file-editing") {
      const sid = eventSessionId!;
      dispatch(fileEditing({ sessionId: sid, path: event.primaryPath }));
      return;
    }

    if (plan.route === "file-edited") {
      const sid = eventSessionId!;
      dispatch(fileEdited({ sessionId: sid, filePaths: event.filePaths, now, diffPayload: event.diffPayload }));
      return;
    }

    // plan.route === "live-task-event"
    let workspaceSnapshot: WorkspaceSummary | null = workspace;

    if (event.filePaths.length > 0) {
      await refreshTouchedFiles(event.filePaths);
    }

    const isTaskActivated = event.eventType === "task-activated";
    const needsWorkspaceRefresh = isTaskActivated || !workspaceSnapshot;

    if (needsWorkspaceRefresh) {
      workspaceSnapshot = await refreshWorkspaceSummary();
      if (!workspaceSnapshot) return;
    } else {
      const cockpitTab = openTabs.find(
        (tab): tab is LiveCockpitTab => tab.id === LIVE_COCKPIT_TAB_ID && tab.kind === "live-cockpit",
      );
      if (cockpitTab?.cockpitChecklistPath && event.filePaths.includes(cockpitTab.cockpitChecklistPath)) {
        workspaceSnapshot = await refreshWorkspaceSummary();
        if (!workspaceSnapshot) return;
      }
    }

    let taskMatch: ReturnType<typeof findTaskForPath> | null = null;
    if (event.taskPath && workspaceSnapshot) {
      taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
      if (!taskMatch) {
        workspaceSnapshot = await refreshWorkspaceSummary();
        if (workspaceSnapshot) taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
      }
    }

    const hasEventSession = eventSessionId !== null;
    const effectiveLiveSid =
      isTaskActivated && hasEventSession ? eventSessionId! : liveTerminalSessionId!;

    if (isTaskActivated && hasEventSession && eventSessionId !== liveTerminalSessionId) {
      setLiveSessionId(eventSessionId);
    }

    if (event.taskPath) {
      await rememberTerminalSessionTask(effectiveLiveSid, taskMatch?.task.path ?? event.taskPath, workspaceSnapshot, isTaskActivated);
    }

    if (isTaskActivated) {
      dispatch(taskActivated({ sessionId: effectiveLiveSid }));
      await openTaskCockpitForTask(taskMatch?.task ?? null, true);
    }

    onFileActivity?.();
  }

  harnessEventHandlerRef.current = handleHarnessEvent;

  // ---- Tauri event subscription (mount once, refresh handler via ref) ----
  useEffect(() => {
    let cancelled = false;
    let unlistenFn: (() => void) | null = null;

    listen<HarnessGuiEvent>("harness-activity", (event) => {
      void harnessEventHandlerRef.current(event.payload);
    }).then((unlisten) => {
      if (cancelled) {
        unlisten();
      } else {
        unlistenFn = unlisten;
      }
    });

    return () => {
      cancelled = true;
      unlistenFn?.();
    };
  }, []);

  return {
    activeTerminalSessionId,
    setActiveTerminalSessionId: setActiveSessionId,
    liveTerminalSessionId,
    setLiveTerminalSessionId: setLiveSessionId,
    sessionStatuses: stableSessionStatuses,
    terminalSessionTaskPaths: sessionsById,
    setTerminalSessionTaskPaths: (paths: Record<number, string | null> | ((prev: Record<number, string | null>) => Record<number, string | null>)) => {
      const currentState: Record<number, string | null> = {};
      for (const [sid, s] of Object.entries(sessionsById)) {
        currentState[Number(sid)] = s?.taskPath ?? null;
      }
      const resolved = typeof paths === "function" ? paths(currentState) : paths;
      for (const [sid, tp] of Object.entries(resolved)) {
        dispatch(taskRemembered({ sessionId: Number(sid), taskPath: tp }));
      }
    },
    editingNowPath,
    turns,
    syncTaskSelectionForTerminalSession,
  };
}
