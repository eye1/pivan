import { useRef, useState } from "react";
import type { GitRepoStatus, OpenTab } from "../types";
import { listGitChanges, gitDiffUnified } from "../services/git";

const DEFAULT_CONTEXT_LINES = 3;

export function useGitDiff({
  openTabs,
  setWorkspaceError,
}: {
  openTabs: OpenTab[];
  setWorkspaceError: (message: string | null) => void;
}) {
  const [gitStatus, setGitStatus] = useState<GitRepoStatus | null>(null);
  const [selectedDiffPath, setSelectedDiffPath] = useState<string | null>(null);
  const [diffPatch, setDiffPatch] = useState<string | null>(null);
  const [contextLines, setContextLines] = useState(DEFAULT_CONTEXT_LINES);
  const [isLoadingGitStatus, setIsLoadingGitStatus] = useState(false);
  const [isLoadingDiff, setIsLoadingDiff] = useState(false);
  const [diffNotice, setDiffNotice] = useState<string | null>(null);

  // Keep a ref to the latest selectedDiffPath so reloadDiff can use it
  const selectedDiffPathRef = useRef<string | null>(null);
  selectedDiffPathRef.current = selectedDiffPath;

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

  async function loadDiff(path: string, ctxLines = contextLines) {
    setIsLoadingDiff(true);
    try {
      const patch = (await gitDiffUnified(path, ctxLines)) ?? "";
      const openProjectTab = openTabs.find((tab) => tab.path === path && tab.source === "project");
      const isDirty = openProjectTab?.isDirty ?? false;
      setDiffPatch(patch);
      setDiffNotice(isDirty ? "Unsaved editor changes are not included in this diff yet." : null);
      setWorkspaceError(null);
    } catch (error) {
      setWorkspaceError(`Failed to load diff for ${path}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsLoadingDiff(false);
    }
  }

  async function changeContextLines(delta: number) {
    const next = Math.max(0, contextLines + delta);
    setContextLines(next);
    const path = selectedDiffPathRef.current;
    if (path) void loadDiff(path, next);
  }

  return {
    gitStatus,
    selectedDiffPath,
    setSelectedDiffPath,
    diffPatch,
    setDiffPatch,
    contextLines,
    isLoadingGitStatus,
    isLoadingDiff,
    diffNotice,
    setDiffNotice,
    loadGitStatus,
    loadDiff,
    changeContextLines,
  };
}
