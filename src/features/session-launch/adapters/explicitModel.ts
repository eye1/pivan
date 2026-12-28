import {
  piRpcReleaseLaunchModelHold,
  piRpcSendRawAndWaitForResponsePayload,
} from "../../../services/piRpc";
import { confirmExplicitModel, type LaunchModel } from "../application/explicitModel";

export async function setExplicitModel(
  sessionId: string,
  model: LaunchModel,
  isCurrent = () => true,
) {
  await confirmExplicitModel(model, {
    request: (type, fields) =>
      piRpcSendRawAndWaitForResponsePayload(
        sessionId,
        JSON.stringify({ id: crypto.randomUUID(), type, ...fields }),
        [type],
      ),
    pause: () => new Promise((resolve) => setTimeout(resolve, 1_500)),
    isCurrent,
  });
  if (isCurrent()) await piRpcReleaseLaunchModelHold(sessionId);
}
