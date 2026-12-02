import type { PiAuthEventEnvelope, PiAuthLiveEvent } from "../domain/authTypes";

type LoginRequest = { operationId: string; providerId: string; method: "oauth" | "api_key" };
type StartOutcome = { status: "started" | "cancelled" } | { status: "failed"; error: unknown };

export function createLiveAuthWorkflow(ports: {
  listen: (receive: (event: PiAuthEventEnvelope) => void) => Promise<() => void>;
  start: (request: LoginRequest) => Promise<unknown>;
  cancel: (operationId: string) => Promise<void>;
}) {
  let operationId: string | null = null;
  let unlisten: (() => void) | null = null;
  const finish = () => {
    operationId = null;
    unlisten?.();
    unlisten = null;
  };
  return {
    get operationId() {
      return operationId;
    },
    finish,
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
