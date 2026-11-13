import type { AvailableModel } from "../types/piRpc";

export type DefaultPiModel = Pick<AvailableModel, "provider" | "id">;

export function formatPiModelLabel(model: DefaultPiModel) {
  return `${model.provider}/${model.id}`;
}

export function piModelValue(model: DefaultPiModel) {
  return `${model.provider}\u0000${model.id}`;
}

function isSubscriptionRoute(model: AvailableModel): boolean {
  return model.provider === "claude-code" || model.provider === "openai-codex";
}

export function piModelsSubscriptionFirst(models: AvailableModel[]): AvailableModel[] {
  const subscription: AvailableModel[] = [];
  const other: AvailableModel[] = [];
  for (const model of models) {
    (isSubscriptionRoute(model) ? subscription : other).push(model);
  }
  return [...subscription, ...other];
}

export function piModelGroup(model: AvailableModel): string {
  if (isSubscriptionRoute(model)) return "Subscription";
  if (model.authMethod === "oauth") return "OAuth · billing depends on provider";
  if (model.authMethod === "api-key") return "API key / other credentials";
  return "Other credentials · authentication unknown";
}

export function piModelRouteLabel(model: AvailableModel): string {
  if (model.provider === "claude-code") return "Claude Code";
  const provider = model.provider === "anthropic" ? "Anthropic · Direct" : model.provider;
  const method =
    model.authMethod === "oauth"
      ? "OAuth"
      : model.authMethod === "api-key"
        ? "API key"
        : "Authentication unknown";
  return `${provider} · ${method}`;
}

export function piModelFilterMatch(model: DefaultPiModel, query: string) {
  const q = query.toLowerCase();
  return (
    model.id.toLowerCase().includes(q) ||
    model.provider.toLowerCase().includes(q) ||
    formatPiModelLabel(model).toLowerCase().includes(q)
  );
}
