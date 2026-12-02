import type { PayloadAction } from "@reduxjs/toolkit";
import { projectContext, type ContextComposition } from "../../../shared/contextComposition";
import type { PiRpcState } from "./piRpcSlice";

export interface ContextFacts {
  contextGeneration?: number;
  contextComposition?: ContextComposition;
}

export function receiveContextComposition(
  state: PiRpcState,
  action: PayloadAction<{
    sessionId: string;
    connectionGeneration: number | undefined;
    contextGeneration: number | undefined;
    value: ContextComposition;
  }>,
) {
  const { sessionId, connectionGeneration, contextGeneration, value } = action.payload;
  const session = state.sessions[sessionId];
  if (
    !session?.isConnected ||
    session.connectionGeneration !== connectionGeneration ||
    session.contextGeneration !== contextGeneration
  )
    return;
  if (
    value.state === "known" &&
    (value.capacity !== session.contextWindow ||
      (value.identity &&
        (value.identity.model !== session.currentModel ||
          value.identity.sessionPath !== (session.activeSessionPath ?? null))))
  )
    return;
  if (value.reason === "identity-changed") {
    session.contextComposition = { state: "unavailable", reason: value.reason };
    return;
  }
  if (value.state === "known" && projectContext(value)) {
    session.contextComposition = value;
    return;
  }
  session.contextComposition = {
    ...session.contextComposition,
    state: value.state === "known" ? "unavailable" : value.state,
    reason: value.state === "known" ? "inconsistent-usage" : value.reason,
  };
}
