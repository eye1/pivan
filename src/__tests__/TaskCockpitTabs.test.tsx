import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { capturedBindings } from "./callbackCapture";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
import { TaskCockpitTabs } from "../features/cockpit/ui/TaskCockpitShell";

describe("TaskCockpitTabs presentation", () => {
  it.each([false, true])(
    "keeps caption-only names, decorative icons and stable selection with readable Tech Spec: %s",
    (hasReadableTechSpec) => {
      const onSelectTab = vi.fn();
      const props = {
        activeTab: "general" as const,
        hasAssignedTask: true,
        tabAvailability: { techSpec: hasReadableTechSpec, friction: true, smoke: true, git: true },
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

describe("TaskCockpitTabs approved help text", () => {
  const approved: Array<[string, string]> = [
    ["Session", "AI conversation feed."],
    [
      "Indicators",
      "Cost and performance insights. Use it to find inefficiencies and optimise agentic workflow.",
    ],
    ["Plan", "Task\u2019s implementation plan."],
    ["Tech Spec", "Task\u2019s technical specification."],
    ["Checklist", "Task\u2019s progress."],
    ["Diff", "Captured edits via edit/write tool calls."],
    ["Git", "Repository changes."],
    ["Debug", "AI messages and tool activity for easier inspection."],
    ["Details", "Task\u2019s operational details."],
    ["Trace", "Task\u2019s work history. In most cases not intended for operator."],
  ];
  it("exposes exact approved text on hover and as description while keeping caption names", () => {
    render(
      <TaskCockpitTabs
        activeTab="plan"
        hasAssignedTask
        tabAvailability={{ techSpec: true, friction: true, smoke: true, git: true }}
        frictionBadgeCount={0}
        smokeBadgeCount={0}
        diffBadgeCount={0}
        gitBadgeCount={0}
        checklistProgress={null}
        onSelectTab={vi.fn()}
      />,
    );
    for (const [caption, text] of approved) {
      const button = screen.getByRole("button", { name: new RegExp(`^${caption}`) });
      expect(button).toHaveAttribute("title", text);
      expect(button).toHaveAccessibleDescription(text);
    }
    expect(screen.getByRole("button", { name: "Git" })).toHaveAccessibleName("Git");
    expect(screen.getByRole("button", { name: "Session" })).toHaveAccessibleName("Session");
  });
  it("adds no help text to Friction or Smoke", () => {
    render(
      <TaskCockpitTabs
        activeTab="plan"
        hasAssignedTask
        tabAvailability={{ techSpec: false, friction: true, smoke: true, git: true }}
        frictionBadgeCount={0}
        smokeBadgeCount={0}
        diffBadgeCount={0}
        gitBadgeCount={0}
        checklistProgress={null}
        onSelectTab={vi.fn()}
      />,
    );
    for (const name of [/Friction/, /Smoke/]) {
      expect(screen.getByRole("button", { name })).not.toHaveAttribute("title");
      expect(screen.getByRole("button", { name })).not.toHaveAttribute("aria-description");
    }
  });
});

describe("TaskCockpitTabs responsive placement", () => {
  it("removes task controls without replacing or stealing focus from surviving buttons", () => {
    const props = {
      activeTab: "diff" as const,
      hasAssignedTask: true,
      tabAvailability: { techSpec: true, friction: true, smoke: true, git: true },
      diffBadgeCount: 9,
      gitBadgeCount: 4,
      frictionBadgeCount: 2,
      smokeBadgeCount: 3,
      checklistProgress: null,
      onSelectTab: vi.fn(),
    };
    const { rerender } = render(<TaskCockpitTabs {...props} />);
    const diff = screen.getByRole("button", { name: "Diff9" });
    diff.focus();
    rerender(<TaskCockpitTabs {...props} hasAssignedTask={false} />);
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "🤖Session",
      "📊Indicators",
      "🔺Diff9",
      "🔍Debug",
    ]);
    expect(screen.getByRole("button", { name: "Diff9" })).toBe(diff);
    expect(diff).toHaveFocus();
    expect(diff).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Debug" }));
    expect(props.onSelectTab).toHaveBeenCalledWith("ai");
    rerender(<TaskCockpitTabs {...props} />);
    const plan = screen.getByRole("button", { name: "Plan" });
    plan.focus();
    rerender(<TaskCockpitTabs {...props} hasAssignedTask={false} />);
    expect(plan.isConnected).toBe(false);
    // Passive context updates must not move focus into Session or another control.
    expect(document.activeElement).toBe(document.body);
    diff.focus();
    expect(diff).toHaveFocus();
  });
  it("still packs initially and selects tabs when ResizeObserver is unavailable", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const onSelectTab = vi.fn();
    const { unmount } = render(
      <TaskCockpitTabs
        activeTab="details"
        hasAssignedTask
        tabAvailability={{ techSpec: false, friction: true, smoke: true, git: true }}
        frictionBadgeCount={0}
        smokeBadgeCount={0}
        diffBadgeCount={0}
        gitBadgeCount={0}
        checklistProgress={null}
        onSelectTab={onSelectTab}
      />,
    );
    const details = screen.getByRole("button", { name: "Details" });
    expect(details.style.gridRow).toMatch(/^[12]$/);
    fireEvent.click(details);
    expect(onSelectTab).toHaveBeenCalledWith("details");
    unmount();
  });

  it("observes geometry without capturing selection props or replacing focused buttons", async () => {
    let availableWidth = 350;
    let notifyResize = () => {};
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          notifyResize = callback;
        }
        observe = observe;
        disconnect = disconnect;
      },
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => availableWidth);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      return { width: this.textContent?.includes("512") ? 120 : 80 } as DOMRect;
    });
    const onSelectTab = vi.fn();
    const props = {
      activeTab: "details" as const,
      hasAssignedTask: true,
      tabAvailability: { techSpec: false, friction: true, smoke: true, git: true },
      frictionBadgeCount: 0,
      smokeBadgeCount: 0,
      diffBadgeCount: 0,
      gitBadgeCount: 0,
      checklistProgress: null,
      onSelectTab,
    };
    const { rerender, unmount } = render(<TaskCockpitTabs {...props} />);
    const nav = screen.getByRole("navigation", { name: "Cockpit task tabs" });
    // JSDOM does not load the app stylesheet: supply viewport padding/gap.
    nav.style.padding = "4px";
    const rail = nav.firstElementChild as HTMLElement;
    rail.style.rowGap = "4px";
    notifyResize();
    const buttons = Array.from(nav.querySelectorAll("button"));
    expect(buttons.map((button) => button.style.gridRow)).toEqual([
      "1",
      "1",
      "1",
      "1",
      "2",
      "2",
      "2",
      "2",
      "2",
      "2",
      "2",
    ]);
    expect(observe).toHaveBeenCalledWith(nav);
    buttons.forEach((button) => expect(observe).toHaveBeenCalledWith(button));
    const details = screen.getByRole("button", { name: "Details" });
    details.focus();
    availableWidth = 1200;
    notifyResize();
    expect(buttons.every((button) => button.style.gridRow === "1")).toBe(true);
    const trace = screen.getByRole("button", { name: "Trace" });
    expect(buttons.at(-1)).toBe(trace);
    expect(Number.parseFloat(trace.style.marginLeft)).toBe(1200 - 8 - 80);
    expect(details).toHaveFocus();
    availableWidth = 100;
    notifyResize();
    expect(buttons.slice(1).every((button) => button.style.gridRow === "2")).toBe(true);
    expect(Number.parseFloat(details.style.marginLeft)).toBeGreaterThan(availableWidth);
    expect(Number.parseFloat(trace.style.marginLeft)).toBeGreaterThan(
      Number.parseFloat(details.style.marginLeft),
    );
    const firstCallback = notifyResize;
    const nextOnSelectTab = vi.fn();
    rerender(
      <TaskCockpitTabs
        {...props}
        onSelectTab={nextOnSelectTab}
        tabAvailability={{ techSpec: true, friction: true, smoke: true, git: true }}
        smokeBadgeCount={512}
      />,
    );
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Details" })).toBe(details);
    expect(details).toHaveFocus();
    expect(details).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Smoke/ })).toHaveTextContent("512");
    fireEvent.click(details);
    expect(nextOnSelectTab).toHaveBeenCalledWith("details");
    expect(onSelectTab).not.toHaveBeenCalled();
    availableWidth = 2000;
    notifyResize();
    expect(
      Array.from(nav.querySelectorAll("button")).every((button) => button.style.gridRow === "1"),
    ).toBe(true);
    unmount();
    expect(disconnect).toHaveBeenCalledTimes(2);
    for (const callback of [firstCallback, notifyResize]) {
      const bindings = await capturedBindings(callback);
      expect(bindings).toContain("nav");
      expect(bindings).not.toContain("onSelectTab");
      expect(bindings).not.toContain("activeTab");
    }
  });
});

describe("TaskCockpitTabs badges", () => {
  it("keeps focused Trace unbadged while neighboring badges change", () => {
    const props = {
      activeTab: "plan" as const,
      hasAssignedTask: true,
      tabAvailability: { techSpec: false, friction: true, smoke: true, git: true },
      frictionBadgeCount: 2,
      smokeBadgeCount: 3,
      diffBadgeCount: 4,
      gitBadgeCount: 5,
      checklistProgress: { checked: 1, total: 5 },
      onSelectTab: vi.fn(),
    };
    const { rerender } = render(<TaskCockpitTabs {...props} />);
    const trace = screen.getByRole("button", { name: "Trace" });
    trace.focus();
    rerender(<TaskCockpitTabs {...props} diffBadgeCount={123456} />);
    expect(screen.getByRole("button", { name: "Trace" })).toBe(trace);
    expect(trace.querySelector(".task-cockpit-tab-badge")).toBeNull();
    expect(trace).toHaveFocus();
    expect(trace).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: /Checklist/ })).toHaveTextContent("1/5");
    expect(screen.getByRole("button", { name: /Diff/ })).toHaveTextContent("123456");
    rerender(<TaskCockpitTabs {...props} />);
    expect(trace.querySelector(".task-cockpit-tab-badge")).toBeNull();
    expect(trace).toHaveFocus();
  });
  it("shows available compact Git counts while retaining caption, selection and focus on updates", () => {
    const onSelectTab = vi.fn();
    const props = {
      activeTab: "git" as const,
      hasAssignedTask: true,
      tabAvailability: { techSpec: false, friction: true, smoke: true, git: true },
      frictionBadgeCount: 2,
      smokeBadgeCount: 3,
      diffBadgeCount: 4,
      gitBadgeCount: "1" as number | string | null,
      checklistProgress: { checked: 1, total: 5 },
      onSelectTab,
    };
    const { rerender } = render(<TaskCockpitTabs {...props} />);
    const git = screen.getByRole("button", { name: "Git 1" });
    expect(git.textContent).toBe("🌿Git1");
    expect(git).toHaveAttribute("aria-pressed", "true");
    expect(git.querySelector('[aria-hidden="true"]')).toHaveTextContent("🌿");
    fireEvent.click(git);
    expect(onSelectTab).toHaveBeenCalledWith("git");
    git.focus();
    for (const value of [
      null,
      0,
      "0",
      "Checking",
      "Unavailable",
      "0 · Last-known",
      "0 · Last-known / incomplete",
      "0+",
      "03",
      "3.5",
      "3 files",
      "3 · incomplete",
      "3 · Last-known / other",
      " 3",
      "3\n",
      "3++",
      Number.MAX_SAFE_INTEGER + 1,
      -1,
      1.5,
      NaN,
      Infinity,
    ]) {
      rerender(<TaskCockpitTabs {...props} gitBadgeCount={value} />);
      expect(screen.getByRole("button", { name: "Git" })).toBe(git);
      expect(git.textContent).toBe("🌿Git");
      expect(git.querySelector(".task-cockpit-tab-badge")).toBeNull();
      expect(git).toHaveFocus();
    }
    for (const [value, expected] of [
      [1, "1"],
      [512, "512"],
      ["123456789", "123456789"],
      ["3+", "3+"],
      ["3 · Last-known", "3"],
      ["3 · Last-known / incomplete", "3+"],
    ] as const) {
      rerender(<TaskCockpitTabs {...props} gitBadgeCount={value} />);
      expect(screen.getByRole("button", { name: `Git ${expected}` })).toBe(git);
      expect(git.textContent).toBe(`🌿Git${expected}`);
      expect(git).toHaveFocus();
    }
    expect(screen.getByRole("button", { name: /Diff/ })).toHaveTextContent("Diff4");
    expect(screen.getByRole("button", { name: /Friction/ })).toHaveTextContent("Friction2");
    expect(screen.getByRole("button", { name: /Smoke/ })).toHaveTextContent("Smoke3");
    expect(screen.getByRole("button", { name: /Checklist/ })).toHaveTextContent("Checklist1/5");
  });
  it.each([0, 1, 12, 512])(
    "shows only a positive Smoke total (%i) using existing badge styling",
    (count) => {
      const onSelectTab = vi.fn();
      render(
        <TaskCockpitTabs
          activeTab="plan"
          hasAssignedTask
          tabAvailability={{ techSpec: false, friction: true, smoke: true, git: true }}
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
        hasAssignedTask
        tabAvailability={{ techSpec: true, friction: true, smoke: true, git: true }}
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
      hasAssignedTask: true,
      tabAvailability: { techSpec: false, friction: true, smoke: true, git: true },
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

describe("TaskCockpitTabs Friction and Smoke availability", () => {
  const base = {
    activeTab: "plan" as const,
    hasAssignedTask: true,
    diffBadgeCount: 0,
    gitBadgeCount: 0,
    checklistProgress: null,
    onSelectTab: vi.fn(),
  };
  const names = () => screen.getAllByRole("button").map((button) => button.textContent);

  it("omits Friction and Smoke when unavailable and keeps the remaining buttons", () => {
    render(
      <TaskCockpitTabs
        {...base}
        tabAvailability={{ techSpec: false, friction: false, smoke: false, git: true }}
        frictionBadgeCount={0}
        smokeBadgeCount={0}
      />,
    );
    expect(screen.queryByRole("button", { name: /Friction/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Smoke/ })).toBeNull();
    expect(names()).toEqual([
      "🤖Session",
      "📊Indicators",
      "📝Plan",
      "📋Checklist",
      "🔺Diff",
      "🌿Git",
      "🔍Debug",
      "ℹ️Details",
      "🕘Trace",
    ]);
  });

  it("shows each available tab with its existing badge, leaving the other absent", () => {
    const { rerender } = render(
      <TaskCockpitTabs
        {...base}
        tabAvailability={{ techSpec: false, friction: true, smoke: false, git: true }}
        frictionBadgeCount={3}
        smokeBadgeCount={0}
      />,
    );
    expect(screen.getByRole("button", { name: /Friction/ })).toHaveTextContent("3");
    expect(screen.queryByRole("button", { name: /Smoke/ })).toBeNull();
    rerender(
      <TaskCockpitTabs
        {...base}
        tabAvailability={{ techSpec: false, friction: false, smoke: true, git: true }}
        frictionBadgeCount={0}
        smokeBadgeCount={8}
      />,
    );
    expect(screen.queryByRole("button", { name: /Friction/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Smoke/ })).toHaveTextContent("8");
  });

  it("adds a tab live without moving the selection or replacing other buttons", () => {
    const props = { ...base, frictionBadgeCount: 0, smokeBadgeCount: 1 };
    const { rerender } = render(
      <TaskCockpitTabs
        {...props}
        tabAvailability={{ techSpec: false, friction: false, smoke: false, git: true }}
      />,
    );
    const plan = screen.getByRole("button", { name: "Plan" });
    rerender(
      <TaskCockpitTabs
        {...props}
        tabAvailability={{ techSpec: false, friction: false, smoke: true, git: true }}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBe(plan);
    expect(plan).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Smoke/ })).toHaveAttribute("aria-pressed", "false");
  });
});
