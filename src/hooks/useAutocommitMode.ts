import { useCallback } from "react";
import { joinPath } from "../parsers";
import { createWorkspaceFile, writeWorkspaceFile } from "../services/workspace";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { autoCommitSet } from "../store/slices/uiPrefsSlice";
import type { RootState } from "../store/store";

const SETTINGS_FILE = ".repohub-gui-settings.json";

function settingsPath(workspaceRoot: string) {
  return joinPath(workspaceRoot, SETTINGS_FILE);
}

export function useAutocommitMode({
  workspaceRoot,
  onError,
}: {
  workspaceRoot: string | null;
  onError: (message: string | null) => void;
}) {
  const dispatch = useAppDispatch();
  const autoCommitEnabled = useAppSelector((s: RootState) => s.uiPrefs.autoCommitEnabled);

  const persistAutoCommitEnabled = useCallback(async (nextValue: boolean) => {
    if (!workspaceRoot) return;
    const previousValue = autoCommitEnabled;
    const path = settingsPath(workspaceRoot);
    const content = `${JSON.stringify({ autoCommitEnabled: nextValue }, null, 2)}\n`;
    dispatch(autoCommitSet(nextValue));
    try {
      await writeWorkspaceFile(path, content);
      onError(null);
    } catch {
      try {
        await createWorkspaceFile(workspaceRoot, SETTINGS_FILE, content);
        onError(null);
      } catch (error) {
        dispatch(autoCommitSet(previousValue));
        onError(`Failed to persist auto-commit mode: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }, [dispatch, workspaceRoot, autoCommitEnabled, onError]);

  return {
    autoCommitEnabled,
    setAutoCommitEnabled: persistAutoCommitEnabled,
  };
}
