import type { PiRpcActivityEntry } from "../../../shared/piActivity";

export function derivePromptHistoryEntriesFromActivityLog(
  activityLog: readonly PiRpcActivityEntry[],
): string[] {
  return activityLog
    .filter(
      (entry): entry is Extract<PiRpcActivityEntry, { type: "user-input" }> =>
        entry.type === "user-input",
    )
    .map((entry) => entry.text.trim())
    .filter(Boolean);
}
