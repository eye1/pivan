import type { KanbanStartSessionOverrides } from "../domain/startIntent";
import type { KanbanRunCapabilities } from "./runCapabilities";

type StartSettingsPorts = Pick<KanbanRunCapabilities, "sessions" | "preferences" | "formatError">;

export class StartSelectionError extends Error {}
export class StartModelError extends StartSelectionError {}

export async function closeAfterModelRefusal(
  { sessions }: Pick<KanbanRunCapabilities, "sessions">,
  sessionId: string,
  error: StartModelError,
) {
  try {
    await sessions.close(sessionId);
    return true;
  } catch {
    error.message += ` Could not confirm closure of session ${sessionId}.`;
    return false;
  }
}

async function resolveCurrentPiExecutionModel(
  { sessions, preferences, formatError }: StartSettingsPorts,
  sessionId: string,
  fallbackReason: string,
) {
  try {
    const model = await sessions.readCurrentModel(sessionId);
    if (model) return `${preferences.modelLabel(model)} (Pi current model)`;
    return `Pi default/configured model — unresolved (${fallbackReason}; get_state returned no model)`;
  } catch (error) {
    return `Pi default/configured model — unresolved (${fallbackReason}; ${formatError(
      error,
      "read current Pi model",
    )})`;
  }
}

export async function applyStartSettings(
  ports: StartSettingsPorts,
  rpcSessionId: string,
  sessionOverrides: KanbanStartSessionOverrides | null | undefined,
  strictThinking: boolean,
) {
  const { sessions, preferences, formatError } = ports;
  const overrideWarnings: string[] = [];
  let executionModel: string;
  if (sessionOverrides?.model) {
    const overrideLabel = preferences.modelLabel(sessionOverrides.model);
    try {
      await sessions.setExplicitModel(rpcSessionId, sessionOverrides.model);
      executionModel = `${overrideLabel} (explicit Start override)`;
    } catch (error) {
      throw new StartModelError(
        error instanceof Error && error.message.includes(overrideLabel)
          ? error.message
          : formatError(error, `set requested model ${overrideLabel}`),
      );
    }
  } else {
    const defaultModel = preferences.defaultModel();
    const defaultModelResult = await preferences.applyModel({
      sessionId: rpcSessionId,
      defaultModel,
    });
    if (defaultModelResult.warning) overrideWarnings.push(defaultModelResult.warning);
    if (defaultModelResult.applied && defaultModelResult.modelLabel) {
      executionModel = `${defaultModelResult.modelLabel} (App Settings default)`;
    } else {
      const fallbackReason = defaultModelResult.warning
        ? defaultModelResult.warning
        : "no explicit or App Settings default model was applied";
      executionModel = await resolveCurrentPiExecutionModel(ports, rpcSessionId, fallbackReason);
    }
  }
  if (sessionOverrides?.thinkingLevel && strictThinking) {
    try {
      await sessions.setExplicitThinking(rpcSessionId, sessionOverrides.thinkingLevel);
    } catch (error) {
      throw Object.assign(
        new StartSelectionError(
          `Requested thinking level ${sessionOverrides.thinkingLevel} could not be confirmed; no task input was sent. Preserve the session for recovery.`,
        ),
        { cause: error },
      );
    }
  } else if (sessionOverrides?.thinkingLevel) {
    try {
      const thinkingResult = await preferences.applyThinking({
        sessionId: rpcSessionId,
        requestedLevel: sessionOverrides.thinkingLevel,
        requestLabel: "Pi thinking override",
        modelLabel: sessionOverrides.model
          ? preferences.modelLabel(sessionOverrides.model)
          : executionModel,
      });
      if (thinkingResult.warning) overrideWarnings.push(thinkingResult.warning);
    } catch (error) {
      overrideWarnings.push(
        `Thinking override could not be applied (${formatError(error, "apply thinking override")}).`,
      );
    }
  } else {
    const defaultThinkingResult = await preferences.applyDefaultThinking({
      sessionId: rpcSessionId,
      defaultLevel: preferences.defaultThinking(),
      modelLabel: executionModel,
    });
    if (defaultThinkingResult.warning) overrideWarnings.push(defaultThinkingResult.warning);
  }
  return { executionModel, overrideWarnings };
}
