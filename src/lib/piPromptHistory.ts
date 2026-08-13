import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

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
