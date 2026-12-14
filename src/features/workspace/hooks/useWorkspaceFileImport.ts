import { useState } from "react";
import { useAppStore } from "../../../store/hooks";
import { formatError } from "../../../lib/format";
import { ensureDirectoryLoaded } from "../state/workspaceThunks";
import { expandedPathsSet, projectSelectedPathSet } from "../state/workspaceSlice";
import { workspaceErrorSet } from "../../../store/slices/uiPrefsSlice";
import {
  importDroppedEntries,
  type DroppedEntry,
  type DropResolution,
  type DropResult,
} from "../../../services/workspace";

export type DropPrompt = {
  name: string;
  folder: string;
  choose: (answer: DropResolution) => void;
};

function baseName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function useWorkspaceFileImport(root: string) {
  const store = useAppStore();
  const { dispatch, getState } = store;
  const [prompt, setPrompt] = useState<DropPrompt | null>(null);

  function onError(message: string) {
    dispatch(workspaceErrorSet(message));
  }

  function ask(name: string, folder: string, signal: AbortSignal) {
    return new Promise<DropResolution>((resolve) => {
      if (signal.aborted) {
        resolve("skip");
        return;
      }
      let answered = false;
      const skip = () => choose("skip");
      const choose = (answer: DropResolution) => {
        if (answered) return;
        answered = true;
        signal.removeEventListener("abort", skip);
        setPrompt(null);
        resolve(answer);
      };
      signal.addEventListener("abort", skip, { once: true });
      setPrompt({ name, folder, choose });
    });
  }

  async function onDrop(folder: string | null, paths: string[], signal: AbortSignal) {
    if (!paths.length) {
      onError("This app's items can't be dropped.");
      return;
    }
    if (!folder) return;
    const generation = getState().workspace.directoryGeneration;
    const currentWorkspace = () => {
      const workspace = getState().workspace;
      return workspace.summary?.root === root && workspace.directoryGeneration === generation;
    };
    if (!currentWorkspace()) return;
    dispatch(workspaceErrorSet(null));
    let results: DropResult[] = [];
    const errors: string[] = [];
    try {
      results = await importDroppedEntries(
        root,
        folder,
        paths.map((source) => ({ source })),
      );
      const retry: DroppedEntry[] = [];
      for (const result of results) {
        if (signal.aborted || !currentWorkspace()) break;
        if (result.status !== "conflict") continue;
        const resolution = await ask(baseName(result.destination), baseName(folder), signal);
        retry.push({ source: result.source, resolution });
      }
      if (retry.length && !signal.aborted && currentWorkspace()) {
        const resolved = await importDroppedEntries(root, folder, retry);
        results = [...results.filter((result) => result.status !== "conflict"), ...resolved];
      }
    } catch (error) {
      errors.push(formatError(error, "drop files"));
    }
    if (!currentWorkspace()) return;

    let destination: string | null = null;
    for (const result of results) {
      if (result.status === "moved" || result.status === "copied") destination = result.destination;
    }
    const failures = results.flatMap((result) =>
      result.status === "failed" ? [`${baseName(result.source)}: ${result.reason}`] : [],
    );
    if (failures.length) {
      errors.push(...failures.slice(0, 3));
      if (failures.length > 3) errors.push(`and ${failures.length - 3} more`);
    }
    if (!signal.aborted && errors.length) onError(errors.join(" · "));
    if (!destination && !failures.length) return;

    await dispatch(ensureDirectoryLoaded({ path: folder, forceRefresh: true }));
    if (signal.aborted || !currentWorkspace() || !destination) return;
    const { expandedPaths, directoryEntries } = getState().workspace;
    if (!directoryEntries[folder]?.some(({ path }) => path === destination)) return;
    if (!expandedPaths.includes(folder)) dispatch(expandedPathsSet([...expandedPaths, folder]));
    dispatch(projectSelectedPathSet(destination));
  }

  return { fileDrops: { onDrop, onError }, prompt };
}
