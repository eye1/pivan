import { describe, expect, it } from "vitest";
import { groupSidebarEpics } from "../features/workspace/model/sidebarTaskGroups";
import type { EpicSummary, TaskSummary } from "../types";

function task(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id: "T0001",
    slug: "task",
    path: "/ws/epics/E0001-alpha/T0001-task",
    hasChecklist: true,
    statusText: "🟡 In progress",
    progressText: "50%",
    progressPercent: 50,
    goalText: null,
    notesText: null,
    planGoalText: null,
    planSummaryText: null,
    lock: null,
    ...overrides,
  };
}

function epic(overrides: Partial<EpicSummary>): EpicSummary {
  return {
    id: "E0001",
    slug: "alpha",
    path: "/ws/epics/E0001-alpha",
    statusText: "🟡 In progress",
    tasks: [task()],
    ...overrides,
  };
}

describe("sidebar task groups", () => {
  it("sorts epics by ticket number inside each group", () => {
    const groups = groupSidebarEpics(
      [
        epic({ id: "E0003", slug: "zeta", statusText: "🔵 Active", path: "/ws/zeta" }),
        epic({ id: "E0002", slug: "alpha", statusText: "🔵 Active", path: "/ws/alpha" }),
        epic({ id: "E0005", slug: "omega", statusText: "🟡 In progress", path: "/ws/omega" }),
        epic({ id: "E0004", slug: "beta", statusText: "🟡 In progress", path: "/ws/beta" }),
        epic({ id: "E0007", slug: "done-z", statusText: "✅ Done", path: "/ws/done-z" }),
        epic({ id: "E0006", slug: "done-a", statusText: "✅ Done", path: "/ws/done-a" }),
      ],
      false,
    );

    expect(groups.ongoing.map((item) => item.id)).toEqual(["E0002", "E0003"]);
    expect(groups.activeInitiatives.map((item) => item.id)).toEqual(["E0004", "E0005"]);
    expect(groups.completedInitiatives.map((item) => item.id)).toEqual(["E0006", "E0007"]);
  });

  it("hides task-complete ongoing epics when completed epics are filtered", () => {
    const groups = groupSidebarEpics(
      [
        epic({
          id: "E0002",
          slug: "done-ongoing",
          statusText: "🔵 Active",
          path: "/ws/done-ongoing",
          tasks: [
            task({ id: "T0001", statusText: "✅ Done" }),
            task({ id: "T0002", statusText: "❌ Cancelled" }),
          ],
        }),
        epic({
          id: "E0003",
          slug: "mixed-ongoing",
          statusText: "🔵 Active",
          path: "/ws/mixed-ongoing",
          tasks: [
            task({ id: "T0003", statusText: "✅ Done" }),
            task({ id: "T0004", statusText: "🟡 In progress" }),
          ],
        }),
        epic({
          id: "E0004",
          slug: "empty-ongoing",
          statusText: "🔵 Active",
          path: "/ws/empty-ongoing",
          tasks: [],
        }),
      ],
      true,
    );

    expect(groups.ongoing.map((item) => item.id)).toEqual(["E0003", "E0004"]);
  });

  it("keeps task-complete ongoing epics discoverable when completed epics are shown", () => {
    const groups = groupSidebarEpics(
      [
        epic({
          id: "E0002",
          slug: "done-ongoing",
          statusText: "🔵 Active",
          path: "/ws/done-ongoing",
          tasks: [task({ id: "T0001", statusText: "✅ Done" })],
        }),
        epic({
          id: "E0003",
          slug: "cancelled-ongoing",
          statusText: "🔵 Active",
          path: "/ws/cancelled-ongoing",
          tasks: [task({ id: "T0002", statusText: "❌ Cancelled" })],
        }),
      ],
      false,
    );

    expect(groups.ongoing.map((item) => item.id)).toEqual(["E0002", "E0003"]);
    expect(groups.completedInitiatives).toEqual([]);
  });

  it("hides completed initiatives at epic level without filtering active initiatives by task status", () => {
    const groups = groupSidebarEpics(
      [
        epic({
          id: "E0002",
          slug: "active-with-done-tasks",
          statusText: "🟡 In progress",
          path: "/ws/active-with-done-tasks",
          tasks: [task({ id: "T0001", statusText: "✅ Done" })],
        }),
        epic({
          id: "E0003",
          slug: "completed",
          statusText: "✅ Done",
          path: "/ws/completed",
          tasks: [task({ id: "T0002", statusText: "✅ Done" })],
        }),
      ],
      true,
    );

    expect(groups.activeInitiatives.map((item) => item.id)).toEqual(["E0002"]);
    expect(groups.activeInitiatives[0].tasks).toHaveLength(1);
    expect(groups.completedInitiatives).toEqual([]);
  });
});
