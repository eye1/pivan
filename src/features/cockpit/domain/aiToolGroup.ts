import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import {
  classifyCockpitAiToolName,
  type CockpitAiToolGroup,
} from "../../../shared/cockpitAiToolGroups";
import { deriveAiActivityBrowser } from "./aiActivityBrowser";

export function aiToolGroupForCall(
  activityLog: PiRpcActivityEntry[],
  toolId: string,
): CockpitAiToolGroup | null {
  const call = deriveAiActivityBrowser(activityLog).toolCalls.find(
    (item) => item.id === `tool:${toolId}`,
  );
  return call ? classifyCockpitAiToolName(call.name) : null;
}
