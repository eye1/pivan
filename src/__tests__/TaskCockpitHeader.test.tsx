import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { TaskCockpitHeader } from "../features/cockpit/ui/TaskCockpitShell";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";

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

  it.each([false, true])(
    "shows the lane between status and progress with planning=%s",
    (isPlanning) => {
      const task = makeTaskSummary({ statusText: "In progress", progressPercent: 70 });
      const { container, rerender } = render(
        <TaskCockpitHeader
          epic={null}
          task={task}
          isPlanning={isPlanning}
          kanbanLaneTitle="Review/PR"
        />,
      );
      const chip = screen.getByLabelText("Kanban lane: Review/PR");
      expect(chip.textContent).toBe("Review/PR");
      expect(chip.previousElementSibling?.classList.contains("task-status-badge")).toBe(true);
      expect(chip.nextElementSibling?.classList.contains("task-progress")).toBe(true);
      expect(chip.hasAttribute("tabindex")).toBe(false);
      expect(screen.queryByRole("button")).toBeNull();
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText("70%")).toBeTruthy();
      expect(Boolean(screen.queryByLabelText("Guided task planning session"))).toBe(isPlanning);
      rerender(
        <TaskCockpitHeader epic={null} task={null} isPlanning={isPlanning} kanbanLaneTitle="QA" />,
      );
      expect(screen.getByText("No live task")).toBeTruthy();
      expect(container.querySelector(".task-cockpit-lane-chip")).toBeNull();
    },
  );

  it("keeps the no-live-task header without an empty activity container", () => {
    const { container } = render(<TaskCockpitHeader epic={null} task={null} isPlanning={false} />);
    expect(screen.getByText("No live task")).toBeTruthy();
    expect(container.querySelector(".task-status-cockpit-meta")).toBeNull();
    expect(container.querySelector(".task-cockpit-title-block")?.children).toHaveLength(1);
    expect(container.querySelector(".task-cockpit-live-row")).toBeNull();
    expect(screen.queryByLabelText("Guided task planning session")).toBeNull();
  });
});
