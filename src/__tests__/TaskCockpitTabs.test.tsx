import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskCockpitTabs } from "../features/cockpit/ui/TaskCockpitShell";

describe("TaskCockpitTabs badges", () => {
  it.each([
    [{ checked: 7, total: 12 }, "7/12"],
    [{ checked: 0, total: 12 }, "0/12"],
    [{ checked: 12, total: 12 }, "12/12"],
    [{ checked: 0, total: 0 }, null],
    [null, null],
  ])("renders Checklist progress %j as %s without changing adjacent badges", (progress, text) => {
    const onSelectTab = vi.fn();
    render(
      <TaskCockpitTabs
        activeTab="plan"
        hasReadableTechSpec={true}
        checklistProgress={progress}
        frictionBadgeCount={2}
        diffBadgeCount={3}
        gitBadgeCount={4}
        onSelectTab={onSelectTab}
      />,
    );
    const checklist = screen.getByRole("button", { name: /Checklist/ });
    expect(checklist.querySelector(".task-cockpit-tab-badge")?.textContent ?? null).toBe(text);
    expect(checklist.getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("button", { name: /Plan/ }).getAttribute("aria-pressed")).toBe("true");
    for (const [name, count] of [
      [/Friction/, "2"],
      [/Diff/, "3"],
      [/Git/, "4"],
    ] as const) {
      expect(
        screen.getByRole("button", { name }).querySelector(".task-cockpit-tab-badge")?.textContent,
      ).toBe(count);
    }
    expect(screen.getByRole("button", { name: /Tech Spec/ })).toBeTruthy();
    fireEvent.click(checklist);
    expect(onSelectTab).toHaveBeenCalledWith("checklist");
  });

  it("shares positive-only badge styling and preserves Diff/Git counts and selection", () => {
    const onSelectTab = vi.fn();
    const props = {
      activeTab: "plan" as const,
      hasReadableTechSpec: false,
      frictionBadgeCount: 12,
      diffBadgeCount: 3,
      gitBadgeCount: 4,
      checklistProgress: null,
      onSelectTab,
    };
    const { rerender } = render(<TaskCockpitTabs {...props} />);
    const badge = (name: RegExp) =>
      screen.getByRole("button", { name }).querySelector(".task-cockpit-tab-badge");
    expect(badge(/Friction/)?.textContent).toBe("12");
    expect(badge(/Diff/)?.textContent).toBe("3");
    expect(badge(/Git/)?.textContent).toBe("4");
    fireEvent.click(screen.getByRole("button", { name: /Friction/ }));
    expect(onSelectTab).toHaveBeenCalledWith("friction");
    rerender(<TaskCockpitTabs {...props} frictionBadgeCount={0} activeTab="friction" />);
    expect(badge(/Friction/)).toBeNull();
    expect(badge(/Diff/)?.textContent).toBe("3");
    expect(badge(/Git/)?.textContent).toBe("4");
    expect(screen.getByRole("button", { name: /Friction/ }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    rerender(
      <TaskCockpitTabs {...props} frictionBadgeCount={0} diffBadgeCount={0} gitBadgeCount={0} />,
    );
    expect(document.querySelectorAll(".task-cockpit-tab-badge")).toHaveLength(0);
  });
});
