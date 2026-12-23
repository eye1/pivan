import { listen } from "./nativeTransport";

type PiSessionEpicAttached = { sessionId: string; epicId: string };

export function listenPiSessionEpicAttached(onAttached: (attached: PiSessionEpicAttached) => void) {
  return listen<PiSessionEpicAttached>("pi-rpc:session-epic", ({ payload }) => onAttached(payload));
}
