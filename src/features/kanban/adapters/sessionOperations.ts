import type { KanbanSessionOperations } from "../application/runCapabilities";
import { assertSuccessfulPiNameResponse, confirmedPiSessionName } from "../../../lib/piSessionName";
import {
  piRpcSendRawAndWaitForResponse,
  piRpcSendRawAndWaitForResponsePayload,
  piRpcGetAvailableThinkingLevels,
} from "../../../services/piRpc";

async function confirmedResponse(sessionId: string, type: string, fields: object = {}) {
  const response = await piRpcSendRawAndWaitForResponsePayload(
    sessionId,
    JSON.stringify({ id: crypto.randomUUID(), type, ...fields }),
    [type],
  );
  if (response.success !== true) throw new Error(`Pi did not confirm ${type}.`);
  return response.data as {
    model?: { provider?: string; id?: string; modelId?: string };
    thinkingLevel?: string;
  } | null;
}

/** Wire compatibility only: no workflow policy, state, retries or admission authority. */
export const kanbanSessionOperations: KanbanSessionOperations = {
  async startInput(sessionId, input) {
    // Pi 0.87.1 emits this correlated response after prompt preflight, before
    // waiting for model output. A stdin flush or optimistic Running is not acceptance.
    const response = await piRpcSendRawAndWaitForResponsePayload(
      sessionId,
      JSON.stringify({ id: crypto.randomUUID(), type: "prompt", message: input }),
      ["prompt"],
    );
    if (response.success !== true) {
      throw new Error(
        "Pi did not confirm initial prompt acceptance; preserve the session for reconciliation.",
      );
    }
  },
  async readCurrentModel(sessionId) {
    const response = await piRpcSendRawAndWaitForResponsePayload(
      sessionId,
      JSON.stringify({ type: "get_state" }),
      ["get_state"],
      3_000,
    );
    // The model query intentionally remains lenient, unlike Resume name confirmation.
    const data = response.data as {
      model?: { provider?: string; id?: string; modelId?: string } | null;
    };
    const model = data?.model;
    if (!model?.provider) return null;
    const id = model.id ?? model.modelId;
    return id ? { provider: `${model.provider}`, id: `${id}` } : null;
  },
  setModel(sessionId, model) {
    return piRpcSendRawAndWaitForResponse(
      sessionId,
      JSON.stringify({ type: "set_model", provider: model.provider, modelId: model.id }),
      ["set_model"],
    );
  },
  async setExplicitModel(sessionId, model) {
    await confirmedResponse(sessionId, "set_model", {
      provider: model.provider,
      modelId: model.id,
    });
    const state = await confirmedResponse(sessionId, "get_state");
    if (
      state?.model?.provider !== model.provider ||
      (state.model.id ?? state.model.modelId) !== model.id
    )
      throw new Error("Pi did not confirm the requested model as active.");
  },
  async setExplicitThinking(sessionId, level) {
    const { levels } = await piRpcGetAvailableThinkingLevels(sessionId);
    if (!levels.includes(level))
      throw new Error("The requested thinking level is unavailable for the active model.");
    await confirmedResponse(sessionId, "set_thinking_level", { level });
    const state = await confirmedResponse(sessionId, "get_state");
    if (state?.thinkingLevel !== level)
      throw new Error("Pi did not confirm the requested thinking level.");
  },
  setSessionName(sessionId, name) {
    return piRpcSendRawAndWaitForResponse(
      sessionId,
      JSON.stringify({ type: "set_session_name", name }),
      ["set_session_name"],
    );
  },
  async readSessionName(sessionId) {
    const response = await piRpcSendRawAndWaitForResponsePayload(
      sessionId,
      JSON.stringify({ type: "get_state" }),
      ["get_state"],
    );
    assertSuccessfulPiNameResponse(response, "get_state");
    return confirmedPiSessionName(response.data);
  },
};
