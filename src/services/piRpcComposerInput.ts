import { invoke } from "./nativeTransport";

export function piRpcComposerInput(sessionId: string, unsent: boolean) {
  return invoke<void>("pi_rpc_composer_input", { sessionId, unsent });
}
