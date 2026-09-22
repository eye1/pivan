export type LaunchModel = { provider: string; id: string };
export type LaunchOverrides = { model?: LaunchModel | null; thinkingLevel?: string | null };
export interface PreferenceCapabilities {
  send(sessionId: string, json: string, commands: string[]): Promise<unknown>;
  defaultModel(input: {
    sessionId: string;
    defaultModel: LaunchModel | null | undefined;
  }): Promise<{ warning: string | null }>;
  thinking(input: {
    sessionId: string;
    requestedLevel: string;
    requestLabel: string;
    modelLabel: string | null;
  }): Promise<{ warning: string | null }>;
  defaultThinking(input: {
    sessionId: string;
    defaultLevel: string | null | undefined;
    modelLabel: string | null;
  }): Promise<{ warning: string | null }>;
  formatError(error: unknown, context: string): string;
}

/** Shared precedence only. Callers retain their own preference sampling and labels. */
export async function applyLaunchPreferences(
  request: {
    sessionId: string;
    overrides?: LaunchOverrides | null;
    defaultModel(): LaunchModel | null | undefined;
    defaultThinking(): string | null | undefined;
    includeDefaultModelLabel: boolean;
  },
  ports: PreferenceCapabilities,
  isCurrent: () => boolean = () => true,
): Promise<string[]> {
  const overrideWarnings: string[] = [];
  if (request.overrides?.model) {
    try {
      await ports.send(
        request.sessionId,
        JSON.stringify({
          type: "set_model",
          provider: request.overrides.model.provider,
          modelId: request.overrides.model.id,
        }),
        ["set_model"],
      );
    } catch (error) {
      overrideWarnings.push(
        `Model override could not be applied (${ports.formatError(error, "apply model override")}).`,
      );
    }
  } else {
    const defaultModelResult = await ports.defaultModel({
      sessionId: request.sessionId,
      defaultModel: request.defaultModel(),
    });
    if (defaultModelResult.warning) overrideWarnings.push(defaultModelResult.warning);
  }

  if (!isCurrent()) return overrideWarnings;
  if (request.overrides?.thinkingLevel) {
    try {
      const thinkingResult = await ports.thinking({
        sessionId: request.sessionId,
        requestedLevel: request.overrides.thinkingLevel,
        requestLabel: "Pi thinking override",
        modelLabel: request.overrides.model
          ? `${request.overrides.model.provider}/${request.overrides.model.id}`
          : (request.includeDefaultModelLabel ? request.defaultModel() : null)
            ? `${request.defaultModel()?.provider}/${request.defaultModel()?.id}`
            : null,
      });
      if (thinkingResult.warning) overrideWarnings.push(thinkingResult.warning);
    } catch (error) {
      overrideWarnings.push(
        `Thinking override could not be applied (${ports.formatError(error, "apply thinking override")}).`,
      );
    }
  } else {
    const defaultThinkingResult = await ports.defaultThinking({
      sessionId: request.sessionId,
      defaultLevel: request.defaultThinking(),
      modelLabel: request.overrides?.model
        ? `${request.overrides.model.provider}/${request.overrides.model.id}`
        : (request.includeDefaultModelLabel ? request.defaultModel() : null)
          ? `${request.defaultModel()?.provider}/${request.defaultModel()?.id}`
          : null,
    });
    if (defaultThinkingResult.warning) overrideWarnings.push(defaultThinkingResult.warning);
  }

  return overrideWarnings;
}
