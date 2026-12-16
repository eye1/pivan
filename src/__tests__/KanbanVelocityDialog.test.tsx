import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { KanbanVelocityDialog } from "../features/kanban/ui/KanbanVelocityDialog";
import {
  makeEpicSummary,
  makeTaskSummary,
  makeWorkspaceSummary,
  makeKanbanMetadata,
} from "./factories/index";

const echartsMock = vi.hoisted(() => ({
  dispatchAction: vi.fn(),
  dispose: vi.fn(),
  getOption: vi.fn(),
  init: vi.fn(),
  off: vi.fn(),
  on: vi.fn(),
  resize: vi.fn(),
  setOption: vi.fn(),
}));

vi.mock("echarts/core", () => ({
  init: echartsMock.init,
  use: vi.fn(),
}));

function expectSummaryMetric(label: string, ...values: (string | RegExp)[]) {
  const term = screen.getByText(label, { selector: "dt" });
  const definitions = term.parentElement!.querySelectorAll("dd");
  expect(definitions).toHaveLength(values.length);
  values.forEach((value, index) => expect(definitions[index]).toHaveTextContent(value));
  expect(term.closest("[aria-live]")).toHaveAttribute("aria-live", "polite");
}

const velocityChart = () => screen.getByRole("img", { name: /^Velocity completion/ });

function velocityWorkspace() {
  return makeWorkspaceSummary({
    epics: [
      makeEpicSummary({
        id: "E0007",
        slug: "repohub-gui",
        tasks: [
          makeTaskSummary({
            id: "T0001",
            statusText: "✅ Done",
            kanban: makeKanbanMetadata({ implementationStartedAt: "2026-07-19T10:00:00Z" }),
            completedAt: "2026-07-20T10:00:00Z",
          }),
          makeTaskSummary({
            id: "T0002",
            statusText: "✅ Done",
            kanban: makeKanbanMetadata({ implementationStartedAt: "2026-07-20T09:00:00Z" }),
            completedAt: "2026-07-21T09:00:00Z",
          }),
        ],
      }),
      makeEpicSummary({
        id: "E0001",
        slug: "harness-improvements",
        tasks: [
          makeTaskSummary({
            id: "T0003",
            statusText: "✅ Done",
            kanban: makeKanbanMetadata({ implementationStartedAt: "2026-07-20T22:00:00Z" }),
            completedAt: "2026-07-21T10:00:00Z",
          }),
        ],
      }),
    ],
  });
}

describe("KanbanVelocityDialog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 21, 12, 0));
    echartsMock.init.mockReturnValue({
      dispatchAction: echartsMock.dispatchAction,
      dispose: echartsMock.dispose,
      getOption: echartsMock.getOption,
      off: echartsMock.off,
      on: echartsMock.on,
      resize: echartsMock.resize,
      setOption: echartsMock.setOption,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("renders the Daily summary, charts, legend, and accessible bucket details by default", () => {
    render(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: "Kanban analytics" })).toBeVisible();
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(["Velocity + Median Execution time", "Completed by type", "Completed by area"]);
    expect(screen.getByRole("button", { name: "Daily" })).toHaveAttribute("aria-pressed", "true");
    expectSummaryMetric("Completed", "3 tasks");
    expectSummaryMetric("Period", "Last 30 days", /June 22, 2026.*July 21, 2026/);
    expectSummaryMetric("Median execution time", "1440 min", "3 tickets · 0 excluded");
    expect(screen.getByTitle("E0007 — repohub-gui: 2 completed tasks")).toHaveTextContent("E0007");
    expect(screen.getByTitle("E0001 — harness-improvements: 1 completed task")).toHaveAttribute(
      "aria-label",
      "E0001 — harness-improvements: 1 completed task",
    );
    const charts = screen.getByRole("region", { name: "Analytics charts" });
    expect(charts).toHaveClass("kanban-velocity-body");
    expect(charts).toHaveAttribute("tabindex", "0");
    expect(charts).toContainElement(velocityChart());
    expect(velocityChart()).toHaveAttribute("data-latest-bucket-key", "2026-07-21");
    expect(velocityChart()).toHaveAttribute("data-execution-time-samples", "3");
    expect(
      within(charts).getByRole("button", {
        name: /2 tasks completed .* E0007 — repohub-gui 1, E0001 — harness-improvements 1.*rolling median execution time/,
      }),
    ).toBeVisible();
    expect(echartsMock.setOption).toHaveBeenCalledWith(
      expect.objectContaining({
        series: expect.arrayContaining([
          expect.objectContaining({ name: "7-day rolling median execution time" }),
        ]),
      }),
      true,
    );
  });

  it("changes only the area breakdown when switching epic and shares mode and period changes", () => {
    const classified = (area: string, completedAt: string) =>
      makeTaskSummary({
        statusText: "✅ Done",
        completedAt,
        kanban: makeKanbanMetadata({ classification: { workType: "feature", area } }),
      });
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({ id: "E0001", slug: "first", tasks: [] }),
        makeEpicSummary({
          id: "E0002",
          slug: "second",
          tasks: [
            classified("dashboard", "2026-07-20T12:00:00"),
            classified("dashboard", "2026-07-19T12:00:00"),
          ],
        }),
        makeEpicSummary({
          id: "E0003",
          slug: "third",
          tasks: [
            classified("cli", "2026-07-19T12:00:00"),
            classified("cli", "2026-05-21T12:00:00"),
          ],
        }),
      ],
    });
    const { rerender } = render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    const byType = within(screen.getByRole("region", { name: "Completed by type" }));
    const byArea = within(screen.getByRole("region", { name: "Completed by area" }));
    const picker = byArea.getByRole("combobox", { name: "Epic" });
    expect(picker).toHaveValue("E0002");
    expect(byArea.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "E0001 — first",
      "E0002 — second",
      "E0003 — third",
    ]);
    expect(byArea.getByText("dashboard")).toBeVisible();
    const typeChart = byType.getByRole("img");
    const velocity = velocityChart();
    echartsMock.setOption.mockClear();
    fireEvent.change(picker, { target: { value: "E0003" } });
    expect(byArea.getByText("cli")).toBeVisible();
    expect(byArea.queryByText("dashboard")).not.toBeInTheDocument();
    expect(byType.getByRole("img")).toBe(typeChart);
    expect(velocityChart()).toBe(velocity);
    expect(echartsMock.setOption).toHaveBeenCalledTimes(1);
    expectSummaryMetric("Completed", "3 tasks");

    fireEvent.click(screen.getByRole("button", { name: "Previous daily period" }));
    expect(picker).toHaveValue("E0003");
    expect(byType.getByText("No completed tasks in this period.")).toBeVisible();
    expect(byArea.getByText("No completed tasks for this epic in this period.")).toBeVisible();
    expect(byType.queryByRole("img")).not.toBeInTheDocument();
    expect(byArea.queryByRole("img")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(picker).toHaveValue("E0003");
    expect(byType.getByRole("img")).toBeVisible();
    expect(byArea.getByRole("list", { name: "Completed by area legend" })).toHaveTextContent("2");
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
    expect(picker).toHaveValue("E0003");
    expect(
      byArea.getByText(/May 1, 2026 through May 31, 2026: 1 completed.*cli: 1/),
    ).toBeInTheDocument();

    fireEvent.change(picker, { target: { value: "E0001" } });
    expect(byArea.getByText("No completed tasks for this epic in this period.")).toBeVisible();
    expect(byType.getByRole("img")).toBeVisible();
    rerender(
      <KanbanVelocityDialog
        workspace={{ ...workspace, epics: workspace.epics.slice(1) }}
        onClose={vi.fn()}
      />,
    );
    expect(picker).toHaveValue("E0002");
  });

  it("shows no area picker and retains explicit empty summary values without a workspace", () => {
    render(<KanbanVelocityDialog workspace={null} onClose={vi.fn()} />);
    const area = within(screen.getByRole("region", { name: "Completed by area" }));
    expect(area.queryByRole("combobox")).not.toBeInTheDocument();
    expect(area.getByText("No epics in this workspace.")).toBeVisible();
    expectSummaryMetric("Completed", "0 tasks");
    expectSummaryMetric("Median execution time", "Unavailable", "0 tickets · 0 excluded");
  });

  it("labels Monthly history and clamps the period when older history disappears", () => {
    const workspace = velocityWorkspace();
    workspace.epics[0].tasks.push(
      makeTaskSummary({ statusText: "✅ Done", completedAt: "2023-07-01T12:00:00" }),
    );
    const { rerender } = render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
    expect(screen.getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "true");
    expectSummaryMetric("Period", "Last 12 months", /August 1, 2025.*July 31, 2026/);
    const previous = screen.getByRole("button", { name: "Previous monthly period" });
    const next = screen.getByRole("button", { name: "Next monthly period" });
    expect(next).toBeDisabled();
    fireEvent.click(previous);
    expectSummaryMetric("Period", "12-month period 1 window back", /August 1, 2024.*July 31, 2025/);
    expect(screen.getByRole("status")).toHaveTextContent("this monthly range");
    fireEvent.click(previous);
    fireEvent.click(previous);
    expect(previous).toBeDisabled();
    expectSummaryMetric(
      "Period",
      "12-month period 3 windows back",
      /August 1, 2022.*July 31, 2023/,
    );
    expect(screen.getByRole("status")).toHaveTextContent("No eligible execution-time tickets");
    rerender(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={vi.fn()} />);
    expectSummaryMetric("Period", "Last 12 months", /July 31, 2026/);
    expect(previous).toBeDisabled();
    expect(next).toBeDisabled();
  });

  it("resets the period on mode switch and resets mode and period on reopen", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-05-03T23:59:59" })],
        }),
      ],
    });
    const view = render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    const nextDaily = screen.getByRole("button", { name: "Next daily period" });
    const previousDaily = screen.getByRole("button", { name: "Previous daily period" });
    expect(nextDaily).toBeDisabled();
    fireEvent.click(previousDaily);
    expectSummaryMetric("Period", "30-day period 1 window back", /May 23, 2026.*June 21, 2026/);
    expect(velocityChart()).toHaveAttribute("data-period-offset", "1");
    fireEvent.click(nextDaily);
    expect(nextDaily).toBeDisabled();
    fireEvent.click(previousDaily);

    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(screen.getByRole("button", { name: "Weekly" })).toHaveAttribute("aria-pressed", "true");
    expectSummaryMetric("Period", "Last 12 weeks", /July 26, 2026/);
    expect(screen.getByRole("button", { name: "Next weekly period" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous weekly period" }));
    expectSummaryMetric("Period", "12-week period 1 window back", /May 3, 2026/);
    expect(velocityChart()).toHaveAttribute("data-period-offset", "1");
    view.unmount();

    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Daily" })).toHaveAttribute("aria-pressed", "true");
    expect(velocityChart()).toHaveAttribute("data-period-offset", "0");
  });

  it.each(["Daily", "Weekly"] as const)(
    "clamps %s refresh and advances from the visible period",
    (mode) => {
      const withDate = (date: string) =>
        makeWorkspaceSummary({
          epics: [
            makeEpicSummary({
              tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: date })],
            }),
          ],
        });
      const { rerender } = render(
        <KanbanVelocityDialog workspace={withDate("2025-01-01T12:00:00")} onClose={vi.fn()} />,
      );
      fireEvent.click(screen.getByRole("button", { name: mode }));
      const previous = screen.getByRole("button", {
        name: `Previous ${mode.toLowerCase()} period`,
      });
      for (let i = 0; i < 3; i++) fireEvent.click(previous);
      expect(velocityChart()).toHaveAttribute("data-period-offset", "3");
      const date = mode === "Daily" ? "2026-06-01T12:00:00" : "2026-04-01T12:00:00";
      rerender(<KanbanVelocityDialog workspace={withDate(date)} onClose={vi.fn()} />);
      expect(velocityChart()).toHaveAttribute("data-period-offset", "1");
      expect(previous).toBeDisabled();
      fireEvent.click(previous);
      fireEvent.click(screen.getByRole("button", { name: `Next ${mode.toLowerCase()} period` }));
      expect(velocityChart()).toHaveAttribute("data-period-offset", "0");
      rerender(<KanbanVelocityDialog workspace={makeWorkspaceSummary()} onClose={vi.fn()} />);
      expect(previous).toBeDisabled();
      rerender(
        <KanbanVelocityDialog workspace={withDate("2025-01-01T12:00:00")} onClose={vi.fn()} />,
      );
      expect(previous).toBeEnabled();
    },
  );

  it("preserves refresh zoom, clamps it to the chart, and resets it on period navigation", () => {
    const workspace = velocityWorkspace();
    workspace.epics[0].tasks.push(
      makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-01-01T12:00:00" }),
    );
    const onClose = vi.fn();
    const { rerender } = render(<KanbanVelocityDialog workspace={workspace} onClose={onClose} />);
    const handler = echartsMock.on.mock.calls.find(([event]) => event === "dataZoom")?.[1];
    expect(handler).toEqual(expect.any(Function));
    echartsMock.getOption.mockReturnValue({ dataZoom: [{ startValue: 4, endValue: 10 }] });
    handler();
    rerender(<KanbanVelocityDialog workspace={{ ...workspace }} onClose={onClose} />);
    expect(echartsMock.dispatchAction).toHaveBeenLastCalledWith({
      type: "dataZoom",
      startValue: 4,
      endValue: 10,
    });
    expect(echartsMock.init).toHaveBeenCalledTimes(3);
    expect(echartsMock.dispose).not.toHaveBeenCalled();

    echartsMock.getOption.mockReturnValue({ dataZoom: [{ startValue: 27, endValue: 33 }] });
    handler();
    rerender(<KanbanVelocityDialog workspace={{ ...workspace }} onClose={onClose} />);
    expect(echartsMock.dispatchAction).toHaveBeenLastCalledWith({
      type: "dataZoom",
      startValue: 23,
      endValue: 29,
    });

    echartsMock.dispatchAction.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Previous daily period" }));
    expect(echartsMock.dispatchAction).not.toHaveBeenCalled();
    expect(echartsMock.setOption).toHaveBeenLastCalledWith(
      expect.objectContaining({
        aria: expect.objectContaining({
          label: expect.objectContaining({ description: expect.stringContaining("June 21, 2026") }),
        }),
      }),
      true,
    );
  });

  it("replaces the empty state with current data when workspace props refresh", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <KanbanVelocityDialog workspace={makeWorkspaceSummary()} onClose={onClose} />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "No completed tasks with dated completion evidence were found in this daily range.",
    );
    expect(screen.getByRole("button", { name: "Daily" })).toBeVisible();
    rerender(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={onClose} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expectSummaryMetric("Completed", "3 tasks");
    expect(screen.getByRole("button", { name: /2 tasks completed/ })).toBeVisible();
  });

  it("explains omitted median markers without hiding completion bars", () => {
    const task = makeTaskSummary({
      statusText: "✅ Done",
      completedAt: "2026-07-21T10:00:00Z",
      kanban: makeKanbanMetadata({ implementationStartedAt: "2026-07-21" }),
    });
    const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] });
    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(screen.getByRole("status")).toHaveTextContent(
      "No eligible execution-time tickets were found for the completed tasks in this weekly range. Completion bars remain visible, but median markers are omitted.",
    );
    expectSummaryMetric("Median execution time", "Unavailable", "0 tickets · 1 excluded");
    expect(screen.getByRole("button", { name: /1 task completed/ })).toBeVisible();
    expect(velocityChart()).toHaveAttribute("data-execution-time-excluded", "1");
  });

  it("renders zero minutes with singular ticket wording, not sample wording", () => {
    const completedAt = "2026-07-21T10:00:00Z";
    const task = makeTaskSummary({
      statusText: "✅ Done",
      completedAt,
      kanban: makeKanbanMetadata({ implementationStartedAt: completedAt }),
    });
    const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] });
    const { container } = render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    expectSummaryMetric("Completed", "1 task");
    expectSummaryMetric("Median execution time", "0 min", "1 ticket · 0 excluded");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const wording = [
      screen.getByRole("dialog").textContent,
      ...Array.from(container.querySelectorAll("[aria-label], [title]"), (element) =>
        [element.getAttribute("aria-label"), element.getAttribute("title")].join(" "),
      ),
    ];
    expect(wording.join(" ")).not.toMatch(/\bsamples?\b/i);
  });

  it("labels the Daily line and describes lookback-only rolling points truthfully", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: [
            makeTaskSummary({
              statusText: "✅ Done",
              completedAt: "2026-07-21T10:00:00Z",
              kanban: makeKanbanMetadata({ implementationStartedAt: null }),
            }),
            makeTaskSummary({
              statusText: "✅ Done",
              completedAt: new Date(2026, 5, 20, 12).toISOString(),
              kanban: makeKanbanMetadata({
                implementationStartedAt: new Date(2026, 5, 20, 10).toISOString(),
              }),
            }),
          ],
        }),
      ],
    });
    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    expect(screen.getByText("Line: 7-day rolling median execution time")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "the rolling line uses earlier completions within its 7-day window",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("median markers are omitted");
    expect(velocityChart()).toHaveAccessibleName(
      "Velocity completion and 7-day rolling median execution time chart",
    );
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(screen.queryByText("Line: 7-day rolling median execution time")).not.toBeInTheDocument();
    expect(velocityChart()).toHaveAccessibleName(
      "Velocity completion and median execution time chart",
    );
  });

  it("dismisses through close button, Escape, and backdrop", () => {
    const onClose = vi.fn();
    const { container, rerender } = render(
      <KanbanVelocityDialog workspace={velocityWorkspace()} onClose={onClose} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Close Kanban analytics" }));
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={onClose} />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);

    rerender(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={onClose} />);
    fireEvent.click(container.querySelector(".kanban-velocity-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
