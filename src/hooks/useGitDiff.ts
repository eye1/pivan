import { useState } from "react";
import type { GitRepoStatus, OpenTab } from "../types";
import { listGitChanges, readGitHeadFile } from "../services/git";
import { readWorkspaceFile } from "../services/workspace";

export function useGitDiff({
  openTabs,
  setWorkspaceError,
}: {
  openTabs: OpenTab[];
  setWorkspaceError: (message: string | null) => void;
}) {
  const [gitStatus, setGitStatus] = useState<GitRepoStatus | null>(null);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [markdownDiff, setMarkdownDiff] = useState<{ original: string; modified: string } | null>(null);
  const [isLoadingGitStatus, setIsLoadingGitStatus] = useState(false);
  const [isLoadingDiff, setIsLoadingDiff] = useState(false);
  const [markdownDiffNotice, setMarkdownDiffNotice] = useState<string | null>(null);

  async function loadGitStatus(path: string) {
    setIsLoadingGitStatus(true);
    try {
      const nextStatus = await listGitChanges(path);
      setGitStatus(nextStatus);
      setSelectedDiffPath((current) => {
        if (current && nextStatus?.files.some((file) => file.path === current)) return current;
        return nextStatus?.files[0]?.path ?? null;
      });
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to inspect git changes: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsLoadingGitStatus(false);
    }
  }

  async function loadDiff(path: string) {
    setIsLoadingDiff(true);
    try {
      const original = (await readGitHeadFile(path)) ?? "";
      const openProjectTab = openTabs.find((tab) => tab.path === path && tab.source === "project");
      let modified = openProjectTab?.savedContent ?? "";
      if (!openProjectTab) {
        try {
          modified = await readWorkspaceFile(path);
        } catch {
          modified = "";
        }
      }
      const isDirty = openProjectTab?.isDirty ?? false;
      setMarkdownDiff({ original, modified });
      setMarkdownDiffNotice(isDirty ? "Unsaved editor changes are not included in this diff yet." : null);
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsLoadingDiff(false);
    }
  }

  return {
    gitStatus,
    selectedDiffPath,
    setSelectedDiffPath,
    markdownDiff,
    setMarkdownDiff,
    isLoadingGitStatus,
    isLoadingDiff,
    markdownDiffNotice,
    setMarkdownDiffNotice,
    loadGitStatus,
    loadDiff,
  };
}
