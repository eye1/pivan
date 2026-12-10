import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { deriveTaskBrief } from "../features/kanban/model/kanbanBoard";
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

  describe("task brief", () => {
    const goal = "Operators see each task brief in the Cockpit header and can expand it.";

    it("shows the same brief as Details and expands it in a popover", () => {
      const task = makeTaskSummary({ goalText: goal });
      render(<TaskCockpitHeader epic={null} task={task} isPlanning={false} />);
      const trigger = screen.getByRole("button", { name: "Task brief" });
      expect(trigger.textContent).toBe("");
      expect(trigger.closest(".task-cockpit-title-row")?.firstElementChild).toBe(
        trigger.closest(".task-cockpit-brief"),
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.click(trigger);
      expect(screen.getByRole("dialog", { name: "Task brief" }).textContent).toBe(
        deriveTaskBrief(task, null),
      );
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
    });

    it("is a focusable native button that closes on Escape and returns focus", () => {
      render(
        <TaskCockpitHeader
          epic={null}
          task={makeTaskSummary({ goalText: goal })}
          isPlanning={false}
        />,
      );
      const trigger = screen.getByRole("button", { name: "Task brief" });
      expect(trigger.tagName).toBe("BUTTON");
      expect(trigger.getAttribute("type")).toBe("button");
      trigger.focus();
      expect(document.activeElement).toBe(trigger);
      fireEvent.click(trigger);
      expect(screen.getByRole("dialog")).toBeTruthy();
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(document.activeElement).toBe(trigger);
      fireEvent.click(trigger);
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    it("closes on an outside click but not on a click inside the popover", () => {
      render(
        <div>
          <span>outside</span>
          <TaskCockpitHeader
            epic={null}
            task={makeTaskSummary({ goalText: goal })}
            isPlanning={false}
          />
        </div>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Task brief" }));
      fireEvent.pointerDown(screen.getByRole("dialog"));
      expect(screen.getByRole("dialog")).toBeTruthy();
      fireEvent.pointerDown(screen.getByText("outside"));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("follows a changed brief and is hidden for the slug fallback and without a task", () => {
      const { rerender } = render(
        <TaskCockpitHeader
          epic={null}
          task={makeTaskSummary({ goalText: goal })}
          isPlanning={false}
        />,
      );
      rerender(
        <TaskCockpitHeader
          epic={null}
          task={makeTaskSummary({ goalText: "Updated brief for the operator." })}
          isPlanning={false}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Task brief" }));
      expect(screen.getByRole("dialog").textContent).toBe("Updated brief for the operator.");
      rerender(<TaskCockpitHeader epic={null} task={makeTaskSummary()} isPlanning={false} />);
      expect(screen.queryByRole("button", { name: "Task brief" })).toBeNull();
      rerender(<TaskCockpitHeader epic={null} task={null} isPlanning={false} />);
      expect(screen.queryByRole("button", { name: "Task brief" })).toBeNull();
    });
  });

  describe("Now line", () => {
    const goal = "Operators see each task brief in the Cockpit header and can expand it.";
    const midPhase = [
      "## Phases",
      "",
      "### Phase 1 — Build",
      "- [x] Done item",
      "- [-] Cancelled item",
      "### Phase 2 — Ship",
      "- [x] Merged",
      "- [ ] Open the PR",
      "- [ ] Later item",
      "### Phase 3 — Close",
      "- [ ] Close it",
    ].join("\n");

    function openPopover(checklistContent: string | null, goalText: string | null = goal) {
      render(
        <TaskCockpitHeader
          epic={null}
          task={makeTaskSummary({ goalText })}
          isPlanning={false}
          checklistContent={checklistContent}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Task brief" }));
      return screen.getByRole("dialog", { name: "Task brief" });
    }

    it("names the first phase with an open item and its first open item", () => {
      const dialog = openPopover(midPhase);
      expect(dialog.textContent).toBe(`${goal}Now: Phase 2 — Ship — Open the PR`);
    });

    it("skips cancelled items and says when every phase is complete", () => {
      const done = ["## Phases", "### Phase 1 — A", "- [x] One", "- [-] Two"].join("\n");
      expect(openPopover(done).textContent).toBe(`${goal}Now: all phases complete`);
    });

    it("shows no Now line without phases", () => {
      expect(openPopover("# Task\n\n## Goal\n\nText").textContent).toBe(goal);
    });

    it("truncates a long item to one line", () => {
      const long = `## Phases\n### Phase 1 — A\n- [ ] ${"word ".repeat(60)}`;
      const text = openPopover(long).textContent ?? "";
      expect(text.endsWith("…")).toBe(true);
      expect(text).not.toContain("\n");
    });

    it("shows the icon for a slug-only brief when a Now line exists and follows checklist edits", () => {
      const task = makeTaskSummary();
      const { rerender } = render(
        <TaskCockpitHeader epic={null} task={task} isPlanning={false} checklistContent={null} />,
      );
      expect(screen.queryByRole("button", { name: "Task brief" })).toBeNull();
      rerender(
        <TaskCockpitHeader
          epic={null}
          task={task}
          isPlanning={false}
          checklistContent={midPhase}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Task brief" }));
      expect(screen.getByRole("dialog").textContent).toBe("Now: Phase 2 — Ship — Open the PR");
      rerender(
        <TaskCockpitHeader
          epic={null}
          task={task}
          isPlanning={false}
          checklistContent={midPhase.replace("- [ ] Open the PR", "- [x] Open the PR")}
        />,
      );
      expect(screen.getByRole("dialog").textContent).toBe("Now: Phase 2 — Ship — Later item");
    });

    it("leaves task-less and Create-request popovers without a Now line", () => {
      const { rerender } = render(
        <TaskCockpitHeader
          epic={null}
          task={null}
          isPlanning={false}
          checklistContent={midPhase}
        />,
      );
      expect(screen.queryByRole("button", { name: "Task brief" })).toBeNull();
      rerender(
        <TaskCockpitHeader
          epic={null}
          task={null}
          isPlanning={false}
          checklistContent={midPhase}
          createRequest={{
            sessionId: 1,
            intake: { taskTypeLabel: "Feature", idea: "Add a thing" } as never,
          }}
        />,
      );
      fireEvent.click(screen.getByRole("button", { name: "Create request" }));
      expect(screen.getByRole("dialog").textContent).toBe("Type: Feature\n\nAdd a thing");
    });
  });
});
