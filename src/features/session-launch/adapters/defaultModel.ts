import {
  piRpcGetAvailableModelsSnapshot,
  piRpcSendRawAndWaitForResponse,
} from "../../../services/piRpc";
import { applyDefaultPiModelPreference as applyPreference } from "../application/modelPreference";
export {
  formatPiModelLabel,
  piModelValue,
  piModelFilterMatch,
  type DefaultPiModel,
} from "../application/modelPreference";

type ModelPreferenceInput = Parameters<typeof applyPreference>[0];
export function applyDefaultPiModelPreference(
  input: Omit<ModelPreferenceInput, "getAvailableModels" | "sendRawAndWaitForResponse"> &
    Partial<Pick<ModelPreferenceInput, "getAvailableModels" | "sendRawAndWaitForResponse">>,
) {
  return applyPreference({
    ...input,
    getAvailableModels: input.getAvailableModels ?? piRpcGetAvailableModelsSnapshot,
    sendRawAndWaitForResponse: input.sendRawAndWaitForResponse ?? piRpcSendRawAndWaitForResponse,
  });
}
