import type { AvailableModel } from "../types/piRpc";

export type DefaultPiModel = Pick<AvailableModel, "provider" | "id">;

export function formatPiModelLabel(model: DefaultPiModel) {
  return `${model.provider}/${model.id}`;
}

export function piModelValue(model: DefaultPiModel) {
  return `${model.provider}\u0000${model.id}`;
}

export function piModelFilterMatch(model: DefaultPiModel, query: string) {
  const q = query.toLowerCase();
  return (
    model.id.toLowerCase().includes(q) ||
    model.provider.toLowerCase().includes(q) ||
    formatPiModelLabel(model).toLowerCase().includes(q)
  );
}
