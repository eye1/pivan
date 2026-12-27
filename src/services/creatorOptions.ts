import { invoke } from "./nativeTransport";

export function setCreatorOptions(sessionId: string, autostart: boolean, assistantId?: string) {
  return invoke<string | null>("creator_options", { sessionId, autostart, assistantId });
}
