import type { OpenTab } from "../../../shared/editorTabs";
import type { LogTailSnapshot } from "../../../shared/logTail";

export type LogPreviewRequest = { workspace: string; path: string; allowFallback?: boolean };

type OpenState = {
  owner: { root: string } | null;
  activeTabId: string | null;
  activation: number;
  order: readonly string[];
  tabs: Readonly<Record<string, OpenTab>>;
  aborted: boolean;
};

type LogPreviewPorts = {
  state(): OpenState;
  activate(id: string | null): void;
  read(workspace: string, path: string): Promise<LogTailSnapshot>;
  openOutside(workspace: string, path: string): Promise<boolean>;
  opened(snapshot: LogTailSnapshot): void;
  visited(path: string): void;
  clearError(): void;
  reportError(error: unknown): void;
};

export async function readLogSnapshot(
  read: LogPreviewPorts["read"],
  workspace: string,
  path: string,
): Promise<LogTailSnapshot> {
  try {
    return await read(workspace, path);
  } catch (error) {
    return {
      state: "unavailable",
      path,
      text: "",
      message: String(error),
      size: 0,
      start: 0,
      version: "",
      omittedPrefix: false,
    };
  }
}

export async function openLogPreview(
  { workspace, path, allowFallback = true }: LogPreviewRequest,
  ports: LogPreviewPorts,
) {
  const initial = ports.state();
  if (initial.owner?.root !== workspace) return;
  const visit = (tab: OpenTab | undefined) => {
    if (tab?.kind !== "log-preview" || tab.snapshot.state !== "ready") return;
    ports.visited(tab.path);
    ports.clearError();
  };
  const existing = initial.order.find((id) => {
    const tab = initial.tabs[id];
    return tab.kind === "log-preview" && tab.workspace === workspace && tab.path === path;
  });
  if (existing) {
    ports.activate(existing);
    visit(ports.state().tabs[existing]);
    return;
  }

  ports.activate(initial.activeTabId);
  const activation = ports.state().activation;
  const isCurrent = () => {
    const latest = ports.state();
    return (
      !latest.aborted &&
      latest.owner === initial.owner &&
      latest.activation === activation &&
      latest.activeTabId === initial.activeTabId
    );
  };
  const snapshot = await readLogSnapshot(ports.read, workspace, path);
  if (!isCurrent()) return;
  if (snapshot.state === "rejected" && allowFallback) {
    try {
      const openedExternally = await ports.openOutside(workspace, path);
      if (!isCurrent()) return;
      if (openedExternally) {
        ports.clearError();
        return;
      }
    } catch (error) {
      if (isCurrent()) ports.reportError(error);
      return;
    }
  }
  ports.opened(snapshot);
  const { activeTabId, tabs } = ports.state();
  const tab = activeTabId ? tabs[activeTabId] : undefined;
  if (tab?.kind === "log-preview" && tab.workspace === workspace && tab.path === snapshot.path)
    visit(tab);
}
