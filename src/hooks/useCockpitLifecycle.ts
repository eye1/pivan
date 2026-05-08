import { useRef, useMemo } from "react";
import { LIVE_COCKPIT_TAB_ID, type LiveCockpitTab, type OpenTab, type TaskSummary } from "../types";
import { joinPath } from "../parsers";
import { readWorkspaceFile } from "../services/workspace";

export function useCockpitLifecycle({
  openTabs,
  setOpenTabs,
  setActiveTabId,
  selectedTask,
  setWorkspaceError,
}: {
  openTabs: OpenTab[];
  setOpenTabs: React.Dispatch<React.SetStateAction<OpenTab[]>>;
  setActiveTabId: React.Dispatch<React.SetStateAction<string | null>>;
  selectedTask: TaskSummary | null;
  setWorkspaceError: (error: string | null) => void;
}) {
  const openingRef = useRef<Set<string>>(new Set());

  const isLiveCockpitOpen = useMemo(
    () => openTabs.some((tab) => tab.id === LIVE_COCKPIT_TAB_ID),
    [openTabs],
  );

  async function openTaskCockpitForTask(task: TaskSummary | null, shouldActivate = true) {
    const tabId = LIVE_COCKPIT_TAB_ID;
    if (openingRef.current.has(tabId)) {
      if (shouldActivate) setActiveTabId(tabId);
      return;
    }
    openingRef.current.add(tabId);
    try {
      const checklistPath = task ? joinPath(task.path, "checklist.md") : null;
      const checklistContent = checklistPath
        ? await readWorkspaceFile(checklistPath).catch(() => "")
        : "";
      const tracePath = task?.latestVersion
        ? joinPath(joinPath(task.path, task.latestVersion), "trace.md")
        : null;
      const traceContent = tracePath
        ? await readWorkspaceFile(tracePath).catch(() => null)
        : null;
      const tab: LiveCockpitTab = {
        id: tabId,
        path: task?.path ?? LIVE_COCKPIT_TAB_ID,
        name: "Cockpit",
        content: "",
        savedContent: "",
        isDirty: false,
        language: "markdown",
        isMarkdown: true,
        isImage: false,
        imageUrl: null,
        isReadOnly: true,
        kind: "live-cockpit",
        cockpitTaskPath: task?.path ?? undefined,
        cockpitChecklistPath: checklistPath ?? undefined,
        cockpitChecklistContent: checklistContent,
        cockpitTracePath: tracePath,
        cockpitTraceContent: traceContent,
      };
      setOpenTabs((current) => [...current.filter((item) => item.id !== tabId), tab]);
      if (shouldActivate) setActiveTabId(tabId);
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(
        `Failed to open live cockpit${task ? ` for ${task.id}` : ""}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      openingRef.current.delete(tabId);
    }
  }

  async function openTaskCockpit() {
    await openTaskCockpitForTask(selectedTask, true);
  }

  return { isLiveCockpitOpen, openTaskCockpitForTask, openTaskCockpit };
}
