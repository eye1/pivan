/** Compatibility setup for the protected pre-extraction assertions. These are real
 * production adapters + workflows, not mocked internal collaborators. New pure
 * workflow tests use the application API directly without this React/Redux setup.
 */
import { createSessionEventContext } from "../../features/session-events/index";
import { createPiRpcEventRouter as createRouter } from "../../features/session-events/application/router";
import { createSessionRoutingState } from "../../features/session-events/application/contracts";
import { handlePiRpcResponse as handleResponse } from "../../features/session-events/application/response";
import type { PiRpcResponsePayload } from "../../types/piRpc";

type Options = Parameters<typeof createSessionEventContext>[0];
export function handlePiRpcResponse(
  options: Pick<Options, "sessionId" | "dispatch" | "setters" | "setRpcCommands"> & {
    payload: PiRpcResponsePayload;
    runActive?: boolean;
  },
) {
  const context = createSessionEventContext({
    ...options,
    cockpitSessionId: null,
    pendingPromptPreviewRef: { current: null },
    setWorkspaceCommands: () => {},
  });
  handleResponse({ ...context, payload: options.payload, runActive: options.runActive });
}

export function createPiRpcEventRouter(
  options: Options & {
    isCancelled(): boolean;
    runGitSync(phase: "start" | "turn-done"): void;
  },
) {
  return createRouter({
    ...createSessionEventContext(options),
    state: createSessionRoutingState(),
    isCancelled: options.isCancelled,
    runGitSync: options.runGitSync,
  });
}
