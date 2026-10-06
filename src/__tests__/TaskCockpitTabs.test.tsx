import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TaskCockpitTabs } from "../features/cockpit/ui/TaskCockpitShell";

describe("TaskCockpitTabs presentation", () => {
  it.each([false, true])(
    "keeps caption-only names, decorative icons and stable selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const onSelectTab = vi.fn();
      const props = {
        activeTab: "general" as const,
        hasReadableTechSpec,
        frictionBadgeCount: 0,
        smokeBadgeCount: 0,
        diffBadgeCount: 0,
        gitBadgeCount: 0,
        checklistProgress: null,
        onSelectTab,
      };
      const { rerender } = render(<TaskCockpitTabs {...props} />);
      const indicators = screen.getByRole("button", { name: "Indicators" });
      const debug = screen.getByRole("button", { name: "Debug" });
      expect(indicators.querySelector('[aria-hidden="true"]')).toHaveTextContent("📊");
      expect(debug.querySelector('[aria-hidden="true"]')).toHaveTextContent("🔍");
      expect(
        screen.getByRole("button", { name: "Trace" }).querySelector('[aria-hidden="true"]'),
      ).toHaveTextContent("🕘");
      expect(screen.queryByRole("button", { name: "General" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Tech Spec" }) !== null).toBe(
        hasReadableTechSpec,
      );
      expect(indicators).toHaveAttribute("aria-pressed", "true");
      expect(debug).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(indicators);
      fireEvent.click(debug);
      expect(onSelectTab.mock.calls).toEqual([["general"], ["ai"]]);
      rerender(<TaskCockpitTabs {...props} activeTab="ai" />);
      expect(indicators).toHaveAttribute("aria-pressed", "false");
      expect(debug).toHaveAttribute("aria-pressed", "true");
    },
  );
});

describe("TaskCockpitTabs badges", () => {
  it.each([0, 1, 12, 512])(
    "shows only a positive Smoke total (%i) using existing badge styling",
    (count) => {
      const onSelectTab = vi.fn();
      render(
        <TaskCockpitTabs
          activeTab="plan"
          hasReadableTechSpec={false}
          frictionBadgeCount={2}
          smokeBadgeCount={count}
          diffBadgeCount={3}
          gitBadgeCount={4}
          checklistProgress={{ checked: 1, total: 5 }}
          onSelectTab={onSelectTab}
        />,
      );
      const smoke = screen.getByRole("button", { name: /^Smoke/ });
      expect(smoke.querySelector(".task-cockpit-tab-badge")?.textContent ?? null).toBe(
        count > 0 ? String(count) : null,
      );
      expect(smoke.querySelector('[aria-hidden="true"]')).toHaveTextContent("📷");
      expect(smoke).toHaveAttribute("aria-pressed", "false");
      fireEvent.click(smoke);
      expect(onSelectTab).toHaveBeenCalledWith("smoke-screenshots");
    },
  );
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
        smokeBadgeCount={0}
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
      smokeBadgeCount: 0,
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
