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

export type PromptHistoryPosition = { index: number; draft: string } | null;

export function retainPromptHistoryPosition(position: PromptHistoryPosition, length: number) {
  return position && position.index < length ? position : null;
}

export function promptHistoryPriority(
  key: string,
  position: PromptHistoryPosition,
  text: string,
  caret: number,
): "before-autocomplete" | "after-autocomplete" | undefined {
  if (key !== "ArrowUp" && key !== "ArrowDown") return;
  if (position) return "before-autocomplete";
  if (key === "ArrowDown") return;
  if (!text.trim()) return "before-autocomplete";
  const firstLineBreak = text.indexOf("\n");
  if (firstLineBreak === -1 || caret <= firstLineBreak) return "after-autocomplete";
}

export function navigatePromptHistory(
  entries: readonly string[],
  position: PromptHistoryPosition,
  direction: "ArrowUp" | "ArrowDown",
  text: string,
): { position: PromptHistoryPosition; text: string } | undefined {
  if (!entries.length) return;
  if (direction === "ArrowUp") {
    const index = position ? Math.max(0, position.index - 1) : entries.length - 1;
    return { position: { index, draft: position?.draft ?? text }, text: entries[index] };
  }
  if (!position) return;
  if (position.index >= entries.length - 1) return { position: null, text: position.draft };
  const index = position.index + 1;
  return { position: { ...position, index }, text: entries[index] };
}
