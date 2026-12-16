import {
  defaultThinkingPreview,
  unavailableDefaultThinkingMessage,
  type DefaultThinkingContext,
  type ThinkingChoicesSnapshot,
} from "../domain/defaultThinking";

type DefaultThinkingOutcome =
  | { kind: "open"; levels: readonly string[] }
  | { kind: "unavailable" | "failed"; message: string }
  | { kind: "aborted" };

type ThinkingChoicePorts = {
  whenReady: () => Promise<ThinkingChoicesSnapshot>;
  isCurrent: () => boolean;
  settle: (outcome: DefaultThinkingOutcome) => void;
};

export async function chooseDefaultThinking(
  context: DefaultThinkingContext,
  prepared: ThinkingChoicesSnapshot["models"],
  ports: ThinkingChoicePorts,
): Promise<void> {
  const preview = defaultThinkingPreview(prepared, context.model);
  if (preview.exact) {
    if (ports.isCurrent()) ports.settle({ kind: "open", levels: preview.levels });
    return;
  }
  return settlePreparedThinking(context, ports);
}

async function settlePreparedThinking(context: DefaultThinkingContext, ports: ThinkingChoicePorts) {
  let outcome: DefaultThinkingOutcome;
  try {
    const { models, warning } = await ports.whenReady();
    if (warning && !models.length) throw new Error(warning);
    const preview = defaultThinkingPreview(models, context.model);
    outcome = preview.exact
      ? { kind: "open", levels: preview.levels }
      : {
          kind: "unavailable",
          message: unavailableDefaultThinkingMessage(context, preview.reason),
        };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      outcome = { kind: "aborted" };
    } else {
      const message = error instanceof Error ? error.message : String(error);
      outcome = {
        kind: "failed",
        message: `Pi thinking capabilities unavailable; using Pi default when needed. ${message}`,
      };
    }
  }
  if (ports.isCurrent()) ports.settle(outcome);
}
