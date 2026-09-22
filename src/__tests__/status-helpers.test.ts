import { describe, it, expect } from "vitest";
import {
  isDoneTask,
  isActiveTask,
  compactStatus,
  statusToneClass,
  isOngoingEpic,
  isCompletedEpic,
  computeEpicProgressPercent,
} from "../parsers/status-helpers";
import { makeTaskSummary } from "./factories/index";
import type { EpicSummary, TaskSummary } from "../types";

// ═══════════════════════════════════════════════════════════════════
// isDoneTask / isActiveTask — regression for T0024 false-positive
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

  it("🟡 with 'done' in description body is NOT done (T0005 regression)", () => {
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

  it("excludes tasks with 'cancelled' in status text", () => {
    const tasks: TaskSummary[] = [
      makeTaskSummary({ statusText: "Task cancelled", progressPercent: 0 }),
      makeTaskSummary({ statusText: "✅ Done", progressPercent: 100 }),
    ];
    expect(computeEpicProgressPercent(tasks)).toBe(100);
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
