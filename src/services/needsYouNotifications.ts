import { invoke, listen, type UnlistenFn } from "./nativeTransport";

let pendingSave: Promise<boolean> | undefined;

export async function readNeedsYouNotifications(): Promise<boolean> {
  await pendingSave?.catch(() => undefined);
  return invoke<boolean>("get_needs_you_notifications");
}

export async function saveNeedsYouNotifications(enabled: boolean): Promise<boolean> {
  const save = invoke<boolean>("set_needs_you_notifications", { enabled });
  pendingSave = save;
  try {
    return await save;
  } finally {
    if (pendingSave === save) pendingSave = undefined;
  }
}

export interface NeedsYouTarget {
  workspace: string;
  sessionId: string;
  task: string | null;
}

const NEEDS_YOU_CLICK = "needs-you-clicked";

export function listenNeedsYouClick(
  handler: (target: NeedsYouTarget) => void,
): Promise<UnlistenFn> {
  return listen<NeedsYouTarget>(NEEDS_YOU_CLICK, ({ payload }) => handler(payload));
}
