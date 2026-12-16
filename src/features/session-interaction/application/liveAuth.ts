import type {
  PiAuthEventEnvelope,
  PiAuthLiveEvent,
  PiAuthPromptRequest,
} from "../domain/authTypes";

type LoginRequest = { operationId: string; providerId: string; method: "oauth" | "api_key" };
type StartOutcome = { status: "started" | "cancelled" } | { status: "failed"; error: unknown };
type PromptResponseRequest = { operationId: string; promptId: string; value: string };
export type PromptResponseUpdate =
  { status: "sending" | "sent" } | { status: "failed"; error: unknown };

export function createLiveAuthWorkflow(ports: {
  listen: (receive: (event: PiAuthEventEnvelope) => void) => Promise<() => void>;
  start: (request: LoginRequest) => Promise<unknown>;
  cancel: (operationId: string) => Promise<void>;
  respond: (request: PromptResponseRequest) => Promise<void>;
}) {
  let operationId: string | null = null;
  let activePrompt: PiAuthPromptRequest | null = null;
  let unlisten: (() => void) | null = null;
  const finish = () => {
    operationId = null;
    activePrompt = null;
    unlisten?.();
    unlisten = null;
  };
  return {
    get operationId() {
      return operationId;
    },
    finish,
    setPrompt(prompt: PiAuthPromptRequest | null) {
      activePrompt = prompt;
    },
    async respond(
      prompt: PiAuthPromptRequest,
      value: string,
      publish: (update: PromptResponseUpdate) => void,
    ) {
      const id = operationId;
      if (!id || activePrompt !== prompt) return;
      const stillCurrent = () => operationId === id && activePrompt === prompt;
      publish({ status: "sending" });
      try {
        await ports.respond({ operationId: id, promptId: prompt.id, value });
      } catch (error) {
        if (stillCurrent()) publish({ status: "failed", error });
        return;
      }
      if (!stillCurrent()) return;
      activePrompt = null;
      publish({ status: "sent" });
    },
    cancel() {
      const id = operationId;
      if (!id) return false;
      operationId = null;
      const keepLocalAuthRetired = () => undefined;
      void ports.cancel(id).catch(keepLocalAuthRetired);
      finish();
      return true;
    },
    async start(
      request: LoginRequest,
      receive: (event: PiAuthLiveEvent) => void,
    ): Promise<StartOutcome> {
      operationId = request.operationId;
      activePrompt = null;
      try {
        const release = await ports.listen((envelope) => {
          if (envelope.operationId === operationId) receive(envelope.event);
        });
        if (operationId !== request.operationId) {
          release();
          return { status: "cancelled" };
        }
        unlisten = release;
        await ports.start(request);
        return { status: operationId === request.operationId ? "started" : "cancelled" };
      } catch (error) {
        if (operationId !== request.operationId) return { status: "cancelled" };
        finish();
        return { status: "failed", error };
      }
    },
  };
}
