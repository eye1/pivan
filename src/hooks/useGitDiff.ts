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
  const [diffOriginalContent, setDiffOriginalContent] = useState<string | null>(null);
  const [diffModifiedContent, setDiffModifiedContent] = useState<string | null>(null);
  const [isLoadingGitStatus, setIsLoadingGitStatus] = useState(false);
  const [isLoadingDiff, setIsLoadingDiff] = useState(false);
  const [diffNotice, setDiffNotice] = useState<string | null>(null);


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
      const openProjectTab = openTabs.find((tab) => tab.path === path && tab.kind === "project-file");
      const isDirty = openProjectTab?.isDirty ?? false;

      const [headResult, workingResult] = await Promise.allSettled([
        readGitHeadFile(path),
        readWorkspaceFile(path),
      ]);

      const original = headResult.status === "fulfilled" ? (headResult.value ?? "") : "";
      const modified = workingResult.status === "fulfilled"
        ? workingResult.value
        : (openProjectTab?.savedContent ?? "");

      const notices: string[] = [];
      if (isDirty) {
        notices.push("Unsaved editor changes are not included in this diff yet.");
      }
      if (headResult.status === "fulfilled" && headResult.value === null) {
        notices.push("New file — no HEAD version yet.");
      }
      if (workingResult.status === "rejected") {
        notices.push("File missing in working tree — showing deletion against HEAD.");
      }

      setDiffOriginalContent(original);
      setDiffModifiedContent(modified);
      setDiffNotice(notices.length > 0 ? notices.join(" ") : null);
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
    diffOriginalContent,
    diffModifiedContent,
    isLoadingGitStatus,
    isLoadingDiff,
    diffNotice,
    setDiffNotice,
    loadGitStatus,
    loadDiff,
  };
}
