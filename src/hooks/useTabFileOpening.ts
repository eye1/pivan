import { useRef } from "react";
import {
  buildTabId,
  inferLanguage,
  isImagePath,
  isTextPreviewPath,
  joinPath,
} from "../parsers";
import type { OpenTab, TaskSummary, WorkspaceSummary } from "../types";
import {
  openWorkspacePathInDefaultApp,
  readWorkspaceAssetDataUrl,
  readWorkspaceFile,
} from "../services/workspace";

export function useTabFileOpening({
  openTabs,
  setOpenTabs,
  setActiveTabId,
  setWorkspaceError,
}: {
  openTabs: OpenTab[];
  setOpenTabs: React.Dispatch<React.SetStateAction<OpenTab[]>>;
  setActiveTabId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaceError: (error: string | null) => void;
}) {
  const openingTabIdsRef = useRef<Set<string>>(new Set());

  async function openFile(
    path: string,
    source: "project" | "task-artifact" | "task-cockpit" = "project",
  ) {
    const isImage = isImagePath(path);
    const isTextLike = isTextPreviewPath(path);
    if (!isImage && !isTextLike) {
      try {
        await openWorkspacePathInDefaultApp(path);
        setWorkspaceError(null);
      } catch (error) {
        setWorkspaceError(
          `Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      return;
    }

    const tabId = buildTabId(path, source);
    const existingTab = openTabs.find((tab) => tab.id === tabId);
    if (existingTab) {
      setActiveTabId(tabId);
      return;
    }
    if (openingTabIdsRef.current.has(tabId)) {
      setActiveTabId(tabId);
      return;
    }
    openingTabIdsRef.current.add(tabId);

    try {
      const content = isImage ? "" : await readWorkspaceFile(path);
      const name = path.split("/").pop() ?? path;
      const tab: OpenTab = {
        id: tabId,
        path,
        name,
        content,
        savedContent: content,
        isDirty: false,
        language: inferLanguage(path),
        isMarkdown: path.toLowerCase().endsWith(".md"),
        isImage,
        imageUrl: isImage ? await readWorkspaceAssetDataUrl(path) : null,
        isReadOnly: isImage,
        kind: source === "project" ? "project-file" : "task-artifact",
      };
      setOpenTabs((current) =>
        current.some((item) => item.id === tabId) ? current : [...current, tab],
      );
      setActiveTabId(tabId);
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(
        `Failed to open file ${path}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      openingTabIdsRef.current.delete(tabId);
    }
  }

  async function openTaskArtifactForTask(task: TaskSummary, fileName: string) {
    if (fileName === "checklist.md") {
      await openFile(joinPath(task.path, fileName), "task-artifact");
      return;
    }
    const versionFolder = task.latestVersion;
    if (!versionFolder) return;
    await openFile(joinPath(joinPath(task.path, versionFolder), fileName), "task-artifact");
  }

  return { openFile, openTaskArtifactForTask };
}
