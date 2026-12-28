import { piRpcSendRawAndWaitForResponse } from "../../services/piRpc";
import { setExplicitModel } from "./adapters/explicitModel";
import { applyDefaultPiModelPreference } from "./adapters/defaultModel";
import {
  applyDefaultPiThinkingLevelPreference,
  applyPiThinkingLevelForActiveModel,
} from "./adapters/defaultThinking";
import { formatError } from "../../lib/format";
import type { PreferenceCapabilities } from "./application/index";

export function launchPreferenceCapabilities(
  isCurrent: () => boolean = () => true,
): PreferenceCapabilities {
  const send: typeof piRpcSendRawAndWaitForResponse = async (...args) => {
    if (isCurrent()) await piRpcSendRawAndWaitForResponse(...args);
  };
  return {
    setExplicitModel: (sessionId, model) => setExplicitModel(sessionId, model, isCurrent),
    defaultModel: (input) =>
      applyDefaultPiModelPreference({ ...input, sendRawAndWaitForResponse: send }),
    thinking: (input) =>
      applyPiThinkingLevelForActiveModel({ ...input, sendRawAndWaitForResponse: send }),
    defaultThinking: (input) =>
      applyDefaultPiThinkingLevelPreference({ ...input, sendRawAndWaitForResponse: send }),
    formatError,
  };
}
