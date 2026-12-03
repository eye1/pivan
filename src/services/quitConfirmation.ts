import { invoke, listen, type UnlistenFn } from "./nativeTransport";

export function onQuitConfirmationRequested(
  handler: (requestId: number) => void,
): Promise<UnlistenFn> {
  if (!("__TAURI_INTERNALS__" in window)) return Promise.resolve(() => {});
  return listen<number>("quit-confirmation-requested", (event) => handler(event.payload));
}

export function resolveQuitConfirmation(
  requestId: number,
  action: "acknowledge" | "confirm" | "cancel",
): Promise<void> {
  return invoke("resolve_quit_confirmation", { requestId, action });
}

export function closeWindowWithoutConfirmation(): Promise<void> {
  return invoke("close_window_without_confirmation");
}

export function devRequestQuit(source: "menu" | "dock" | "close-button"): Promise<void> {
  return invoke("dev_request_quit", { source });
}
