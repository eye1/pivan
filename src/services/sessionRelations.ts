import type { PiRpcSessionRelations } from "../types/piRpc";
import { invoke, listen } from "./nativeTransport";

export const readSessionRelations = () => invoke<PiRpcSessionRelations>("pi_rpc_session_relations");

export function listenForSessionRelationsChange(refresh: () => void) {
  return listen<void>("pi-rpc:session-relations-changed", () => refresh());
}
