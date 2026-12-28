import { getCurrentWindow } from "@tauri-apps/api/window";

export async function isWindowDisplayed(): Promise<boolean> {
  const window = getCurrentWindow();
  const [visible, minimized] = await Promise.all([window.isVisible(), window.isMinimized()]);
  return visible && !minimized;
}

export function startWindowDragging(): Promise<void> {
  return getCurrentWindow().startDragging();
}

export function observeWindowFullscreen(onChange: (fullscreen: boolean) => void): () => void {
  let disposed = false;
  let unlisten: (() => void) | undefined;
  let revision = 0;
  const subscribe = async () => {
    const window = getCurrentWindow();
    const refresh = async () => {
      const current = ++revision;
      const fullscreen = await window.isFullscreen();
      if (!disposed && current === revision) onChange(fullscreen);
    };
    const remove = await window.onResized(() => void refresh().catch(() => undefined));
    if (disposed) {
      remove();
      return;
    }
    unlisten = remove;
    await refresh();
  };
  void subscribe().catch(() => undefined);
  return () => {
    disposed = true;
    unlisten?.();
  };
}
