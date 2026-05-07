import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { resolveHarnessEventRoute } from "../harnessEvents";
import { findTaskForPath } from "../parsers";
import { applySessionActivityEvent, type SessionActivityBySession } from "../sessionActivity";
import { resolveRememberedTaskPath } from "../sessionSelection";
import { LIVE_COCKPIT_TAB_ID, type AgentStatus, type HarnessGuiEvent, type LiveCockpitTab, type OpenTab, type TaskSummary, type WorkspaceSummary } from "../types";
import { readWorkspaceAssetDataUrl, readWorkspaceFile } from "../services/workspace";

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
  const [activeTerminalSessionId, setActiveTerminalSessionId] = useState<number | null>(null);
  const [liveTerminalSessionId, setLiveTerminalSessionId] = useState<number | null>(null);
  const [terminalSessionTaskPaths, setTerminalSessionTaskPaths] = useState<Record<number, string | null>>({});
  const [sessionActivity, setSessionActivity] = useState<SessionActivityBySession>({});
  const [sessionStatuses, setSessionStatuses] = useState<Map<number, AgentStatus>>(new Map());
  const harnessEventHandlerRef = useRef<(event: HarnessGuiEvent) => Promise<void>>(async () => {});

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

    const rememberedTaskPath = resolveRememberedTaskPath(rememberedTaskPathOverride, terminalSessionTaskPaths, sessionId);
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
    setTerminalSessionTaskPaths((current) => {
      if (current[sessionId] === taskPath) return current;
      return { ...current, [sessionId]: taskPath };
    });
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
    const eventSessionId = event.guiTerminalSessionId ? parseInt(event.guiTerminalSessionId, 10) : null;
    const hasEventSession = eventSessionId !== null && !isNaN(eventSessionId);

    if (hasEventSession) {
      const sid = eventSessionId!;
      switch (event.eventType) {
        case "agent-busy":
          setSessionStatuses((current) => new Map(current).set(sid, "busy"));
          setSessionActivity((current) =>
            applySessionActivityEvent(current, sid, { type: "agent-busy", now: Date.now(), note: event.note }),
          );
          return;
        case "agent-idle":
          setSessionStatuses((current) => new Map(current).set(sid, "idle"));
          setSessionActivity((current) =>
            applySessionActivityEvent(current, sid, { type: "agent-idle", now: Date.now() }),
          );
          return;
        case "agent-retrying":
          setSessionStatuses((current) => new Map(current).set(sid, "retrying"));
          return;
        case "agent-awaiting-input":
          setSessionStatuses((current) => new Map(current).set(sid, "awaiting-input"));
          return;
      }
    }

    const route = resolveHarnessEventRoute(event, eventSessionId, liveTerminalSessionId);
    if (route === "skip") return;

    if (route === "session-ended") {
      const sid = eventSessionId!;
      setSessionStatuses((current) => {
        const next = new Map(current);
        next.delete(sid);
        return next;
      });
      await rememberTerminalSessionTask(sid, null, null, sid === liveTerminalSessionId);
      setSessionActivity((current) => applySessionActivityEvent(current, sid, { type: "session-ended" }));
      return;
    }

    if (route === "file-editing") {
      const sid = eventSessionId!;
      setSessionActivity((current) => applySessionActivityEvent(current, sid, { type: "file-editing", path: event.primaryPath }));
      return;
    }

    if (route === "file-edited") {
      const sid = eventSessionId!;
      const now = Date.now();
      setSessionActivity((current) =>
        applySessionActivityEvent(current, sid, { type: "file-edited", filePaths: event.filePaths, now, diffPayload: event.diffPayload }),
      );
      return;
    }

    let workspaceSnapshot = workspace;

    if (event.filePaths.length > 0) {
      await refreshTouchedFiles(event.filePaths);
      const cockpitTab = openTabs.find((tab): tab is LiveCockpitTab => tab.id === LIVE_COCKPIT_TAB_ID && tab.kind === "live-cockpit");
      if (cockpitTab?.cockpitChecklistPath && event.filePaths.includes(cockpitTab.cockpitChecklistPath)) {
        const refreshed = await refreshWorkspaceSummary();
        if (refreshed) workspaceSnapshot = refreshed;
      }
    }
    if (!workspaceSnapshot) {
      workspaceSnapshot = await refreshWorkspaceSummary();
      if (!workspaceSnapshot) return;
    }

    // For task-activated: always refresh workspace so the cockpit gets current
    // task metadata, and use the event session as the effective live session so
    // the handler works even when the agent runs in a non-live terminal session.
    const isTaskActivated = event.eventType === "task-activated";
    if (isTaskActivated) {
      const refreshed = await refreshWorkspaceSummary();
      if (refreshed) workspaceSnapshot = refreshed;
    }

    let taskMatch: ReturnType<typeof findTaskForPath> | null = null;
    if (event.taskPath) {
      taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
      if (!taskMatch) {
        workspaceSnapshot = await refreshWorkspaceSummary();
        if (workspaceSnapshot) taskMatch = findTaskForPath(workspaceSnapshot, event.taskPath);
      }
    }

    // task-activated promotes the event's session to live so subsequent events
    // (files-updated, etc.) continue to be routed to the right session.
    const effectiveLiveSid =
      isTaskActivated && eventSessionId !== null ? eventSessionId : liveTerminalSessionId!;
    if (isTaskActivated && eventSessionId !== null && eventSessionId !== liveTerminalSessionId) {
      setLiveTerminalSessionId(eventSessionId);
    }

    if (event.taskPath) {
      await rememberTerminalSessionTask(effectiveLiveSid, taskMatch?.task.path ?? event.taskPath, workspaceSnapshot, isTaskActivated);
    }

    if (isTaskActivated) {
      setSessionActivity((current) => applySessionActivityEvent(current, effectiveLiveSid, { type: "task-activated" }));
      await openTaskCockpitForTask(taskMatch?.task ?? null, true);
    }

    onFileActivity?.();
  }

  harnessEventHandlerRef.current = handleHarnessEvent;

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

  const currentSessionActivity = liveTerminalSessionId !== null ? (sessionActivity[liveTerminalSessionId] ?? null) : null;
  const editingNowPath = currentSessionActivity?.editingNowPath ?? null;
  const turns = currentSessionActivity?.turns ?? [];

  return {
    activeTerminalSessionId,
    setActiveTerminalSessionId,
    liveTerminalSessionId,
    setLiveTerminalSessionId,
    sessionStatuses,
    terminalSessionTaskPaths,
    setTerminalSessionTaskPaths,
    sessionActivity,
    setSessionActivity,
    setSessionStatuses,
    editingNowPath,
    turns,
    syncTaskSelectionForTerminalSession,
  };
}
