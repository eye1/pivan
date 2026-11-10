import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

export interface FileWatcherInterests {
  gitLive: boolean;
  liveWorkspaceFiles: string[];
  shallowWorkspaceDirectories?: string[];
}

/** Candidates omitted from native observation, never reusable read/write grants. */
export interface FileWatcherScopeOutcome {
  previewOnlyFiles: string[];
  rejectedWorkspaceFiles: string[];
  rejectedWorkspaceDirectories?: string[];
}

export function setFileWatcherInterests(
  workspaceRoot: string,
  interests: FileWatcherInterests,
): Promise<FileWatcherScopeOutcome> {
  return invoke("set_file_watcher_interests", { workspaceRoot, interests });
}

export interface NativeFileWatchPayload {
  path: string;
  kind: string;
}
export interface FileWatcherHandlers {
  fileChanged(payload: NativeFileWatchPayload): void;
  directoryChanged(payload: NativeFileWatchPayload): void;
  gitMetadataChanged(payload: NativeFileWatchPayload): void;
  /** Failed observation: path is the workspace root, kind is the native error. */
  failed?(payload: NativeFileWatchPayload): void;
}

/** Transport only: no route policy, Redux, navigation or filesystem-scope authority. */
export async function subscribeFileWatcher(handlers: FileWatcherHandlers): Promise<() => void> {
  const subscriptions: UnlistenFn[] = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const unlisten of subscriptions) unlisten();
  };
  try {
    for (const [name, handle] of [
      ["file-changed", handlers.fileChanged],
      ["directory-changed", handlers.directoryChanged],
      ["git-metadata-changed", handlers.gitMetadataChanged],
    ] as const) {
      subscriptions.push(
        await listen<NativeFileWatchPayload>(name, (event) => {
          if (!disposed) handle(event.payload);
        }),
      );
    }
    if (handlers.failed) {
      const failed = handlers.failed;
      subscriptions.push(
        await listen<NativeFileWatchPayload>("file-watcher-failed", (event) => {
          if (!disposed) failed(event.payload);
        }),
      );
    }
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}
