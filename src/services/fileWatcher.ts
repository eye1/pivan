import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface NativeFileWatchPayload {
  path: string;
  kind: string;
}
export interface FileWatcherHandlers {
  fileChanged(payload: NativeFileWatchPayload): void;
  directoryChanged(payload: NativeFileWatchPayload): void;
  gitMetadataChanged(payload: NativeFileWatchPayload): void;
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
    return dispose;
  } catch (error) {
    dispose();
    throw error;
  }
}
