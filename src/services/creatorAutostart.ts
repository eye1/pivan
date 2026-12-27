import { invoke } from "./nativeTransport";

export function recordCreatorAutostart(sessionId: string) {
  return invoke<void>("creator_autostart", { sessionId });
}
