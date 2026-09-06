import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskCockpitTabs } from "../components/cockpit/TaskCockpitShell";

describe("TaskCockpitTabs badges", () => {
  it("shares positive-only badge styling and preserves Diff/Git counts and selection", () => {
    const onSelectTab = vi.fn();
    const props = {
      activeTab: "plan" as const,
      hasReadableTechSpec: false,
      frictionBadgeCount: 12,
      diffBadgeCount: 3,
      gitBadgeCount: 4,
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
