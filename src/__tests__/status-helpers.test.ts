import { describe, it, expect } from "vitest";
import {
  isDoneTask,
  isActiveTask,
  isTodoTask,
  compactStatus,
  statusToneClass,
  isOngoingEpic,
  isCompletedEpic,
  filterVisibleTasks,
  groupTasksByStatus,
  computeEpicProgressPercent,
  normalizeTaskProgressPercent,
} from "../parsers/status-helpers";
import { makeTaskSummary } from "./factories";
import type { EpicSummary, TaskSummary } from "../types";

// ---------------------------------------------------------------------------
// isDoneTask / isActiveTask / isTodoTask — regression for T024 false-positive
// ---------------------------------------------------------------------------

describe("isDoneTask", () => {
  it("✅ prefix → done", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "✅ Done — accepted" }))).toBe(true);
  });

  it("❌ prefix → done", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "❌ Cancelled" }))).toBe(true);
  });

  it("'cancelled' substring → done", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "Task cancelled" }))).toBe(true);
  });

  it("🟡 with 'done' in description body is NOT done (T005 regression)", () => {
    // This was the actual bug: "🟡 In progress — import/export done; ..."
    expect(
      isDoneTask(
        makeTaskSummary({ statusText: "🟡 In progress — import/export done; awaiting review" }),
      ),
    ).toBe(false);
  });

  it("plain 'done' substring is NOT done (removed loose heuristic)", () => {
    expect(isDoneTask(makeTaskSummary({ statusText: "Phase 2 done, phase 3 pending" }))).toBe(
      false,
    );
  });
});

describe("isActiveTask", () => {
  it("🟡 prefix → active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🟡 In progress" }))).toBe(true);
  });

  it("'blocked' in status → active", () => {
    expect(
      isActiveTask(makeTaskSummary({ statusText: "🟡 Phase 4 blocked — ⛔ E0001/T008" })),
    ).toBe(true);
  });

  it("✅ done task is not active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "✅ Done" }))).toBe(false);
  });

  it("🟡 Not started is not active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🟡 Not started" }))).toBe(false);
  });
});

describe("isTodoTask", () => {
  it("🔴 prefix → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "🔴 Not started" }))).toBe(true);
  });

  it("🔵 prefix → todo (proposed)", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "🔵 Proposed" }))).toBe(true);
  });

  it("🟡 Not started → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "🟡 Not started" }))).toBe(true);
  });

  it("✅ done is not todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "✅ Done" }))).toBe(false);
  });
});

describe("compactStatus", () => {
  it("🟡 Not started → 'Not started'", () => {
    expect(compactStatus("🟡 Not started")).toBe("Not started");
  });

  it("🟡 In progress → 'Active'", () => {
    expect(compactStatus("🟡 In progress")).toBe("Active");
  });

  it("✅ Done → 'Done'", () => {
    expect(compactStatus("✅ Done")).toBe("Done");
  });

  it("null → 'Unknown'", () => {
    expect(compactStatus(null)).toBe("Unknown");
  });
});

describe("statusToneClass", () => {
  it("🟡 Not started → 'todo'", () => {
    expect(statusToneClass("🟡 Not started")).toBe("todo");
  });

  it("🟡 In progress → 'active'", () => {
    expect(statusToneClass("🟡 In progress")).toBe("active");
  });

  it("✅ Done → 'done'", () => {
    expect(statusToneClass("✅ Done")).toBe("done");
  });

  it("null → 'neutral'", () => {
    expect(statusToneClass(null)).toBe("neutral");
  });

  it("unknown prefix → 'neutral'", () => {
    expect(statusToneClass("⚠️ Warning")).toBe("neutral");
  });
});

// ---------------------------------------------------------------------------
// compactStatus — edge cases
// ---------------------------------------------------------------------------

describe("compactStatus — edge cases", () => {
  it("undefined statusText → 'Unknown'", () => {
    expect(compactStatus(undefined as unknown as string | null)).toBe("Unknown");
  });

  it("empty string → 'Unknown'", () => {
    expect(compactStatus("")).toBe("Unknown");
  });

  it("🔴 prefix → 'Todo'", () => {
    expect(compactStatus("🔴 Blocked")).toBe("Todo");
  });

  it("🔵 prefix → 'Proposed'", () => {
    expect(compactStatus("🔵 Proposed")).toBe("Proposed");
  });

  it("❌ prefix → 'Cancelled'", () => {
    expect(compactStatus("❌ Cancelled")).toBe("Cancelled");
  });

  it("falls through to raw text for unrecognised pattern", () => {
    expect(compactStatus("Custom Status")).toBe("Custom Status");
  });
});

// ---------------------------------------------------------------------------
// isTodoTask — edge cases
// ---------------------------------------------------------------------------

describe("isTodoTask — edge cases", () => {
  it("null statusText → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: null as unknown as string }))).toBe(true);
  });

  it("empty statusText → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "" }))).toBe(true);
  });

  it("🟡 Not started → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "🟡 Not started" }))).toBe(true);
  });

  it("text containing 'todo' → todo", () => {
    expect(isTodoTask(makeTaskSummary({ statusText: "Todo: implement" }))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isOngoingEpic
// ---------------------------------------------------------------------------

describe("isOngoingEpic", () => {
  function epics(statusText: string): EpicSummary {
    return {
      name: "test",
      statusText,
      id: "e1",
      slug: "test",
      path: "/e1",
      tasks: [],
    } as EpicSummary;
  }

  it("🔵 Active — ongoing → true", () => {
    expect(isOngoingEpic(epics("🔵 Active — ongoing"))).toBe(true);
  });

  it("contains 'ongoing' → true", () => {
    expect(isOngoingEpic(epics("Ongoing migration"))).toBe(true);
  });

  it("✅ Done → false", () => {
    expect(isOngoingEpic(epics("✅ Done"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isCompletedEpic
// ---------------------------------------------------------------------------

describe("isCompletedEpic", () => {
  function epic(statusText: string): EpicSummary {
    return {
      name: "test",
      statusText,
      id: "e1",
      slug: "test",
      path: "/e1",
      tasks: [],
    } as EpicSummary;
  }

  it("✅ prefix → true", () => {
    expect(isCompletedEpic(epic("✅ Done"))).toBe(true);
  });

  it("❌ prefix → true", () => {
    expect(isCompletedEpic(epic("❌ Cancelled"))).toBe(true);
  });

  it("contains 'done' → true", () => {
    expect(isCompletedEpic(epic("All done"))).toBe(true);
  });

  it("🟡 In progress → false", () => {
    expect(isCompletedEpic(epic("🟡 In progress"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// filterVisibleTasks
// ---------------------------------------------------------------------------

describe("filterVisibleTasks", () => {
  it("returns all tasks when hideDone is false", () => {
    const tasks = [
      makeTaskSummary({ statusText: "✅ Done" }),
      makeTaskSummary({ statusText: "🟡 In progress" }),
    ];
    expect(filterVisibleTasks(tasks, false)).toHaveLength(2);
  });

  it("filters out done tasks when hideDone is true", () => {
    const tasks = [
      makeTaskSummary({ statusText: "✅ Done" }),
      makeTaskSummary({ statusText: "🟡 In progress" }),
      makeTaskSummary({ statusText: "❌ Cancelled" }),
    ];
    const filtered = filterVisibleTasks(tasks, true);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.statusText).toBe("🟡 In progress");
  });

  it("returns empty array for empty input", () => {
    expect(filterVisibleTasks([], true)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// groupTasksByStatus
// ---------------------------------------------------------------------------

describe("groupTasksByStatus", () => {
  it("groups tasks into todo/active/done buckets", () => {
    const tasks = [
      makeTaskSummary({ statusText: "🔴 Not started" }),
      makeTaskSummary({ statusText: "🟡 In progress" }),
      makeTaskSummary({ statusText: "✅ Done" }),
      makeTaskSummary({ statusText: "🔵 Proposed" }),
    ];
    const grouped = groupTasksByStatus(tasks);
    expect(grouped.todo).toHaveLength(2); // 🔴 + 🔵
    expect(grouped.active).toHaveLength(1);
    expect(grouped.done).toHaveLength(1);
  });

  it("handles empty arrays", () => {
    const grouped = groupTasksByStatus([]);
    expect(grouped.todo).toEqual([]);
    expect(grouped.active).toEqual([]);
    expect(grouped.done).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// normalizeTaskProgressPercent
// ---------------------------------------------------------------------------

describe("normalizeTaskProgressPercent", () => {
  it("returns explicit progress percent", () => {
    expect(normalizeTaskProgressPercent(makeTaskSummary({ progressPercent: 75 }))).toBe(75);
  });

  it("returns 100 for done tasks without explicit progress", () => {
    expect(
      normalizeTaskProgressPercent(
        makeTaskSummary({ statusText: "✅ Done", progressPercent: null }),
      ),
    ).toBe(100);
  });

  it("returns 50 for active tasks without explicit progress", () => {
    expect(
      normalizeTaskProgressPercent(
        makeTaskSummary({ statusText: "🟡 In progress", progressPercent: null }),
      ),
    ).toBe(50);
  });

  it("returns 0 for todo tasks without explicit progress", () => {
    expect(
      normalizeTaskProgressPercent(
        makeTaskSummary({ statusText: "🟡 Not started", progressPercent: null }),
      ),
    ).toBe(0);
  });

  it("returns explicit progress even for done tasks", () => {
    expect(
      normalizeTaskProgressPercent(makeTaskSummary({ statusText: "✅ Done", progressPercent: 80 })),
    ).toBe(80);
  });
});

// ---------------------------------------------------------------------------
// computeEpicProgressPercent
// ---------------------------------------------------------------------------

describe("computeEpicProgressPercent", () => {
  it("computes average from task progress", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ progressPercent: 100 }),
      makeTaskSummary({ progressPercent: 50 }),
      makeTaskSummary({ progressPercent: 0 }),
    ];
    // (100 + 50 + 0) / 3 = 50
    expect(computeEpicProgressPercent(tasks)).toBe(50);
  });

  it("returns 0 for empty task array", () => {
    expect(computeEpicProgressPercent([])).toBe(0);
  });

  it("rounds to nearest integer", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ progressPercent: 33 }),
      makeTaskSummary({ progressPercent: 33 }),
      makeTaskSummary({ progressPercent: 33 }),
    ];
    // (33+33+33)/3 = 33
    expect(computeEpicProgressPercent(tasks)).toBe(33);
  });
});
