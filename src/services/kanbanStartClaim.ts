import { invoke } from "./nativeTransport";

export function kanbanStartClaim(taskPath: string, releaseToken?: string) {
  return invoke<string>("kanban_start_claim", { taskPath, releaseToken });
}
