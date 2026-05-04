import { useEffect, useState } from "react";
import { joinPath } from "../parsers";
import { createWorkspaceFile, readWorkspaceFile, writeWorkspaceFile } from "../services/workspace";

const SETTINGS_FILE = ".repohub-gui-settings.json";

type RepoHubGuiSettings = {
  autoCommitEnabled?: boolean;
};

function settingsPath(workspaceRoot: string) {
  return joinPath(workspaceRoot, SETTINGS_FILE);
}

function parseSettings(content: string): RepoHubGuiSettings {
  try {
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === "object" ? parsed as RepoHubGuiSettings : {};
  } catch {
    return {};
  }
}

export function useAutocommitMode({
  workspaceRoot,
  onError,
}: {
  workspaceRoot: string | null;
  onError: (message: string | null) => void;
}) {
  const [autoCommitEnabled, setAutoCommitEnabled] = useState(true);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!workspaceRoot) {
      setAutoCommitEnabled(true);
      setIsLoaded(false);
      return;
    }

    void readWorkspaceFile(settingsPath(workspaceRoot))
      .then((content) => {
        if (cancelled) return;
        const parsed = parseSettings(content);
        setAutoCommitEnabled(parsed.autoCommitEnabled ?? true);
        setIsLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setAutoCommitEnabled(true);
        setIsLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceRoot]);

  async function persistAutoCommitEnabled(nextValue: boolean) {
    if (!workspaceRoot) return;
    const previousValue = autoCommitEnabled;
    const path = settingsPath(workspaceRoot);
    const content = `${JSON.stringify({ autoCommitEnabled: nextValue }, null, 2)}\n`;
    setAutoCommitEnabled(nextValue);
    try {
      await writeWorkspaceFile(path, content);
      onError(null);
    } catch {
      try {
        await createWorkspaceFile(workspaceRoot, SETTINGS_FILE, content);
        onError(null);
      } catch (error) {
        setAutoCommitEnabled(previousValue);
        onError(`Failed to persist auto-commit mode: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  return {
    autoCommitEnabled,
    isAutoCommitModeLoaded: isLoaded,
    setAutoCommitEnabled: persistAutoCommitEnabled,
  };
}
