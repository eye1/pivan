import { describe, it, expect } from "vitest";
import {
  isDoneTask,
  isActiveTask,
  isCancelledTask,
  compactStatus,
  statusToneClass,
  isOngoingEpic,
  isCompletedEpic,
  filterVisibleTasks,
  groupTasksByStatus,
  computeEpicProgressPercent,
} from "../parsers/status-helpers";
import { makeTaskSummary } from "./factories";
import type { EpicSummary, TaskSummary } from "../types";

// ═══════════════════════════════════════════════════════════════════
// isDoneTask / isActiveTask — regression for T024 false-positive
// ═══════════════════════════════════════════════════════════════════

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
    expect(
      isDoneTask(
        makeTaskSummary({ statusText: "🟡 In progress — import/export done; awaiting review" }),
      ),
    ).toBe(false);
  });
});

describe("isActiveTask", () => {
  it("🟡 prefix → active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🟡 In progress" }))).toBe(true);
  });

  it("'not started' is NOT active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🟡 Not started" }))).toBe(false);
  });

  it("'in progress' → active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🟡 In progress" }))).toBe(true);
  });

  it("'blocked' → active", () => {
    expect(isActiveTask(makeTaskSummary({ statusText: "🔴 Blocked" }))).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════
// groupTasksByStatus — exercises isTodoTask internally
// ═══════════════════════════════════════════════════════════════════

describe("groupTasksByStatus", () => {
  it("groups tasks into todo/active/done buckets", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ statusText: "🟡 In progress" }),
      makeTaskSummary({ statusText: "✅ Done" }),
      makeTaskSummary({ statusText: null }),
    ];
    const result = groupTasksByStatus(tasks);
    expect(result.done).toHaveLength(1);
    expect(result.active).toHaveLength(1);
    expect(result.todo).toHaveLength(1);
  });

  it("unclassified tasks go to todo", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ statusText: null }),
      makeTaskSummary({ statusText: "🔵 Proposed" }),
    ];
    const result = groupTasksByStatus(tasks);
    expect(result.todo).toHaveLength(2);
    expect(result.active).toHaveLength(0);
  });

  it("cancelled tasks go to done", () => {
    const tasks: TaskSummary[] = [makeTaskSummary({ statusText: "❌ Cancelled" })];
    const result = groupTasksByStatus(tasks);
    expect(result.done).toHaveLength(1);
  });
});

// ═══════════════════════════════════════════════════════════════════
// computeEpicProgressPercent — exercises normalizeTaskProgressPercent
// ═══════════════════════════════════════════════════════════════════

describe("computeEpicProgressPercent", () => {
  it("returns 0 for empty task list", () => {
    expect(computeEpicProgressPercent([])).toBe(0);
  });

  it("averages numeric progressPercent values", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ progressPercent: 100 }),
      makeTaskSummary({ progressPercent: 50 }),
    ];
    const pct = computeEpicProgressPercent(tasks);
    expect(pct).toBe(75);
  });

  it("treats done tasks as 100% regardless of progressPercent", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ statusText: "✅ Done", progressPercent: null }),
    ];
    expect(computeEpicProgressPercent(tasks)).toBe(100);
  });

  it("treats active tasks without progressPercent as 50%", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ statusText: "🟡 In progress", progressPercent: null }),
    ];
    expect(computeEpicProgressPercent(tasks)).toBe(50);
  });

  it("treats unclassified tasks as 0%", () => {
    const tasks: TaskSummary[] = [makeTaskSummary({ progressPercent: null, statusText: null })];
    expect(computeEpicProgressPercent(tasks)).toBe(0);
  });

  it("excludes cancelled tasks from the average", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ statusText: "✅ Done", progressPercent: 100 }),
      makeTaskSummary({ statusText: "✅ Done", progressPercent: 100 }),
      makeTaskSummary({ statusText: "❌ Cancelled", progressPercent: 0 }),
    ];
    expect(computeEpicProgressPercent(tasks)).toBe(100);
  });

  it("returns 0 when all tasks are cancelled", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ statusText: "❌ Cancelled", progressPercent: 0 }),
    ];
    expect(computeEpicProgressPercent(tasks)).toBe(0);
  });
});

// ═══════════════════════════════════════════════════════════════════
// isCancelledTask
// ═══════════════════════════════════════════════════════════════════

describe("isCancelledTask", () => {
  it("returns true for ❌ prefix", () => {
    expect(isCancelledTask(makeTaskSummary({ statusText: "❌ Cancelled" }))).toBe(true);
  });

  it("returns true for 'cancelled' substring", () => {
    expect(isCancelledTask(makeTaskSummary({ statusText: "Task cancelled" }))).toBe(true);
  });

  it("returns false for ✅ Done", () => {
    expect(isCancelledTask(makeTaskSummary({ statusText: "✅ Done" }))).toBe(false);
  });

  it("returns false for 🟡 In progress", () => {
    expect(isCancelledTask(makeTaskSummary({ statusText: "🟡 In progress" }))).toBe(false);
  });

  it("returns false for null statusText", () => {
    expect(isCancelledTask(makeTaskSummary({ statusText: null }))).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════
// compactStatus / statusToneClass
// ═══════════════════════════════════════════════════════════════════

describe("compactStatus", () => {
  it("strips verbose descriptions", () => {
    expect(compactStatus("🟡 In progress — working on feature")).toBe("Active");
    expect(compactStatus("✅ Done")).toBe("Done");
  });
});

describe("statusToneClass", () => {
  it("returns done tone for completed tasks", () => {
    expect(statusToneClass("✅ Done")).toBe("done");
  });

  it("returns active tone for in-progress tasks", () => {
    expect(statusToneClass("🟡 In progress")).toBe("active");
  });

  it("returns todo tone for blocked tasks", () => {
    expect(statusToneClass("🔴 Blocked")).toBe("todo");
  });
});

// ═══════════════════════════════════════════════════════════════════
// filterVisibleTasks — exercises all status classifiers
// ═══════════════════════════════════════════════════════════════════

describe("filterVisibleTasks", () => {
  it("filters out done and cancelled tasks when hideCompleted is true", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ id: "T001", statusText: "✅ Done" }),
      makeTaskSummary({ id: "T002", statusText: "❌ Cancelled" }),
      makeTaskSummary({ id: "T003", statusText: "🟡 In progress" }),
    ];
    const result = filterVisibleTasks(tasks, true);
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("T003");
  });

  it("keeps all tasks when hideCompleted is false", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ id: "T001", statusText: "✅ Done" }),
      makeTaskSummary({ id: "T002", statusText: "🟡 In progress" }),
    ];
    expect(filterVisibleTasks(tasks, false)).toHaveLength(2);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Epic helpers
// ═══════════════════════════════════════════════════════════════════

describe("isOngoingEpic", () => {
  it("returns false for null statusText", () => {
    const epic: EpicSummary = {
      id: "E0001",
      slug: "test",
      path: "/e",
      statusText: null,
      tasks: [],
    };
    expect(isOngoingEpic(epic)).toBe(false);
  });

  it("returns true for Active — ongoing", () => {
    const epic: EpicSummary = {
      id: "E0001",
      slug: "test",
      path: "/e",
      statusText: "🔵 Active — ongoing",
      tasks: [],
    };
    expect(isOngoingEpic(epic)).toBe(true);
  });
});

describe("isCompletedEpic", () => {
  it("returns true when epic statusText starts with ✅", () => {
    const epic: EpicSummary = {
      id: "E0001",
      slug: "test",
      path: "/e",
      statusText: "✅ Done",
      tasks: [],
    };
    expect(isCompletedEpic(epic)).toBe(true);
  });
});
