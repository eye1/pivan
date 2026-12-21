import { invoke, listen, type UnlistenFn } from "./nativeTransport";

export function readNeedsYouNotifications(): Promise<boolean> {
  return invoke<boolean>("get_needs_you_notifications");
}

export function saveNeedsYouNotifications(enabled: boolean): Promise<boolean> {
  return invoke<boolean>("set_needs_you_notifications", { enabled });
}

export interface NeedsYouTarget {
  workspace: string;
  sessionId: string;
  task: string | null;
}

export const NEEDS_YOU_CLICK = "needs-you-clicked";

export function listenNeedsYouClick(
  handler: (target: NeedsYouTarget) => void,
): Promise<UnlistenFn> {
  return listen<NeedsYouTarget>(NEEDS_YOU_CLICK, ({ payload }) => handler(payload));
}
