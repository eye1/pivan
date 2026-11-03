import type { PayloadAction } from "@reduxjs/toolkit";
import { projectContext, type ContextComposition } from "../../../shared/contextComposition";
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
  if (value.reason === "identity-changed") {
    session.contextComposition = { state: "unavailable", reason: value.reason };
    return;
  }
  if (value.state === "known" && projectContext(value)) {
    session.contextComposition = value;
    return;
  }
  // Only validated aggregates are retained by this session owner. Lifecycle facts
  // cannot overwrite numeric content, provenance or the original sampling time.
  session.contextComposition = {
    ...session.contextComposition,
    state: value.state === "known" ? "unavailable" : value.state,
    reason: value.state === "known" ? "inconsistent-usage" : value.reason,
  };
}
