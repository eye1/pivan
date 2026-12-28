export type LaunchModel = { provider: string; id: string };

type ModelReply = { success?: boolean; error?: unknown; data: unknown };
type ModelSelectionPorts = {
  request(command: "set_model" | "get_state", fields?: object): Promise<ModelReply>;
  pause(): Promise<void>;
  isCurrent(): boolean;
};

export class ExplicitModelSelectionError extends Error {}

function confirmedData(command: string, reply: ModelReply) {
  if (reply.success !== true) {
    const data = reply.data as {
      error?: unknown;
      errorMessage?: unknown;
      message?: unknown;
    } | null;
    const detail = reply.error ?? data?.error ?? data?.errorMessage ?? data?.message;
    throw new Error(
      typeof detail === "string" && detail.trim()
        ? detail.trim()
        : `Pi did not confirm ${command}.`,
    );
  }
  return reply.data;
}

export async function confirmExplicitModel(model: LaunchModel, ports: ModelSelectionPorts) {
  const attempt = async () => {
    confirmedData(
      "set_model",
      await ports.request("set_model", { provider: model.provider, modelId: model.id }),
    );
    if (!ports.isCurrent()) return;
    const state = confirmedData("get_state", await ports.request("get_state")) as {
      model?: { provider?: string; id?: string; modelId?: string } | null;
    } | null;
    if (
      state?.model?.provider !== model.provider ||
      (state.model.id ?? state.model.modelId) !== model.id
    )
      throw new Error("Pi did not confirm the requested model as active.");
  };

  if (!ports.isCurrent()) return;
  try {
    await attempt();
  } catch {
    if (!ports.isCurrent()) return;
    await ports.pause();
    if (!ports.isCurrent()) return;
    try {
      await attempt();
    } catch (error) {
      if (!ports.isCurrent()) return;
      const reason = error instanceof Error ? error.message : String(error);
      throw new ExplicitModelSelectionError(
        `Could not set ${model.provider}/${model.id} after two attempts. No prompt was sent. Pi: ${reason}`,
      );
    }
  }
}
