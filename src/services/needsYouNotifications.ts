import { invoke, listen, type UnlistenFn } from "./nativeTransport";

function notificationPreference(get: string, set: string) {
  let pendingSave: Promise<boolean> | undefined;
  return {
    async read(): Promise<boolean> {
      await pendingSave?.catch(() => undefined);
      return invoke<boolean>(get);
    },
    async write(enabled: boolean): Promise<boolean> {
      const save = invoke<boolean>(set, { enabled });
      pendingSave = save;
      try {
        return await save;
      } finally {
        if (pendingSave === save) pendingSave = undefined;
      }
    },
  };
}

export const { read: readNeedsYouNotifications, write: saveNeedsYouNotifications } =
  notificationPreference("get_needs_you_notifications", "set_needs_you_notifications");

export const { read: readSpeakNotifications, write: saveSpeakNotifications } =
  notificationPreference("get_speak_notifications", "set_speak_notifications");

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
