import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TaskCockpitHeader } from "../features/cockpit/ui/TaskCockpitShell";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";

function expectSlot(chip: HTMLElement, className: string) {
  expect(chip.classList.contains(className)).toBe(true);
  expect(chip.previousElementSibling?.classList.contains("task-status-badge")).toBe(true);
  expect(chip.nextElementSibling?.classList.contains("task-progress")).toBe(true);
  expect(chip.tagName).toBe("SPAN");
  expect(chip.hasAttribute("tabindex")).toBe(false);
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
}

describe("TaskCockpitHeader", () => {
  it.each([false, true])("preserves task metadata with planning=%s", (isPlanning) => {
    const task = makeTaskSummary({
      id: "T0876",
      slug: "cockpit-remove-live-file-status-row",
      statusText: "In progress",
      progressPercent: 70,
    });
    const epic = makePivanWorkspaceWithTasks([task]).epics[0];
    const { container } = render(
      <TaskCockpitHeader epic={epic} task={task} isPlanning={isPlanning} />,
    );
    expect(screen.getByText(epic.id)).toBeTruthy();
    expect(screen.getByText("T0876 — cockpit-remove-live-file-status-row")).toBeTruthy();
    expect(screen.getByText("In progress")).toBeTruthy();
    expect(screen.getByText("70%")).toBeTruthy();
    expect(Boolean(screen.queryByLabelText("Guided task planning session"))).toBe(isPlanning);
    expect(container.querySelector(".task-cockpit-title-block")?.children).toHaveLength(1);
    expect(container.querySelector(".task-cockpit-live-row")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    "Intake",
    "Implementation",
    "QA",
    "Review/PR",
    "Integrate",
    "Done",
    undefined,
    null,
    "",
  ])("replaces lane %s with Planning in the post-status slot", (kanbanLaneTitle) => {
    const { container } = render(
      <TaskCockpitHeader
        epic={null}
        task={makeTaskSummary()}
        isPlanning
        kanbanLaneTitle={kanbanLaneTitle}
      />,
    );
    expectSlot(screen.getByLabelText("Guided task planning session"), "task-cockpit-planning-chip");
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
    expect(container.querySelectorAll(".task-cockpit-planning-chip")).toHaveLength(1);
    expect(screen.getByText("50%")).toBeTruthy();
  });

  it.each(["Intake", "Implementation", "QA", "Review/PR", "Integrate", "Done"])(
    "shows only lane %s in the same slot outside planning",
    (kanbanLaneTitle) => {
      render(
        <TaskCockpitHeader
          epic={null}
          task={makeTaskSummary()}
          isPlanning={false}
          kanbanLaneTitle={kanbanLaneTitle}
        />,
      );
      expectSlot(
        screen.getByLabelText(`Kanban lane: ${kanbanLaneTitle}`),
        "task-cockpit-lane-chip",
      );
      expect(screen.queryByLabelText("Guided task planning session")).toBeNull();
    },
  );

  it.each([undefined, null, ""])(
    "omits missing lane %s without changing status/progress",
    (kanbanLaneTitle) => {
      const { container } = render(
        <TaskCockpitHeader
          epic={null}
          task={makeTaskSummary()}
          isPlanning={false}
          kanbanLaneTitle={kanbanLaneTitle}
        />,
      );
      const status = container.querySelector(".task-status-badge");
      expect(status?.nextElementSibling?.classList.contains("task-progress")).toBe(true);
      expect(screen.queryByLabelText(/^Kanban lane:|Guided task planning session/)).toBeNull();
      expect(screen.getByText("50%")).toBeTruthy();
    },
  );

  it("switches planning both ways and follows changed task/lane without stale chips", () => {
    const first = makeTaskSummary({ progressPercent: 70 });
    const second = makeTaskSummary({ id: "T0002", slug: "other", progressPercent: 20 });
    const { rerender } = render(
      <TaskCockpitHeader epic={null} task={first} isPlanning={false} kanbanLaneTitle="Intake" />,
    );
    expectSlot(screen.getByLabelText("Kanban lane: Intake"), "task-cockpit-lane-chip");
    rerender(<TaskCockpitHeader epic={null} task={first} isPlanning kanbanLaneTitle="Intake" />);
    expectSlot(screen.getByLabelText("Guided task planning session"), "task-cockpit-planning-chip");
    expect(screen.queryByLabelText(/^Kanban lane:/)).toBeNull();
    expect(screen.getByText("70%")).toBeTruthy();
    rerender(
      <TaskCockpitHeader epic={null} task={second} isPlanning={false} kanbanLaneTitle="QA" />,
    );
    expectSlot(screen.getByLabelText("Kanban lane: QA"), "task-cockpit-lane-chip");
    expect(screen.queryByLabelText("Guided task planning session")).toBeNull();
    expect(screen.queryByLabelText("Kanban lane: Intake")).toBeNull();
    expect(screen.getByText("T0002 — other")).toBeTruthy();
    expect(screen.getByText("20%")).toBeTruthy();
  });

  it.each([false, true])(
    "preserves no-task fallback with planning=%s and a stale lane",
    (isPlanning) => {
      const { container, rerender } = render(
        <TaskCockpitHeader
          epic={null}
          task={makeTaskSummary()}
          isPlanning={isPlanning}
          kanbanLaneTitle="QA"
        />,
      );
      rerender(
        <TaskCockpitHeader epic={null} task={null} isPlanning={isPlanning} kanbanLaneTitle="QA" />,
      );
      expect(screen.getByText("No live task")).toBeTruthy();
      expect(container.querySelector(".task-status-cockpit-meta")).toBeNull();
      expect(container.querySelector(".task-cockpit-lane-chip")).toBeNull();
      expect(container.querySelector(".task-progress")).toBeNull();
      expect(Boolean(screen.queryByLabelText("Guided task planning session"))).toBe(isPlanning);
      expect(container.querySelector(".task-cockpit-title-block")?.children).toHaveLength(1);
      expect(container.querySelector(".task-cockpit-live-row")).toBeNull();
    },
  );
});
