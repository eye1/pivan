import type { PayloadAction } from "@reduxjs/toolkit";
import type { ContextComposition } from "../../../shared/contextComposition";
import type { PiRpcState } from "./piRpcSlice";

export interface ContextFacts {
  /** Monotonic identity/model ABA fence; raw context never enters Redux. */
  contextGeneration?: number;
  contextComposition?: ContextComposition;
}

/** The existing owner rejects late model/path/connection generations before publishing aggregates. */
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
  session.contextComposition = value;
}
