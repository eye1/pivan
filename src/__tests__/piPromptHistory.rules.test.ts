import { describe, expect, it } from "vitest";
import { derivePromptHistoryEntriesFromActivityLog } from "../features/session-interaction/domain/piPromptHistory";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("derivePromptHistoryEntriesFromActivityLog", () => {
  it("derives ordered non-empty user input entries from activity context", () => {
    const activityLog: PiRpcActivityEntry[] = [
      { type: "status", status: "connected", ts: 1 },
      { type: "user-input", text: " first prompt ", ts: 2 },
      { type: "text", delta: "assistant reply", ts: 3 },
      {
        type: "initial-prompt",
        text: "dispatcher launch prompt",
        source: "kanban-dispatcher",
        ts: 4,
      },
      { type: "user-input", text: "\n\t", ts: 5 },
      { type: "user-input", text: "second prompt", ts: 6 },
    ];

    expect(derivePromptHistoryEntriesFromActivityLog(activityLog)).toEqual([
      "first prompt",
      "second prompt",
    ]);
  });
});
