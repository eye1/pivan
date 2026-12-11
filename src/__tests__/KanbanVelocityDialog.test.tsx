import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { KanbanVelocityDialog } from "../features/kanban/ui/KanbanVelocityDialog";
import {
  makeEpicSummary,
  makeTaskSummary,
  makeWorkspaceSummary,
  makeKanbanMetadata as makeMetadata,
} from "./factories/index";

import { coverageVariants, decodedCoverageMetadata } from "./factories/coverageMetadata";

function makeKanbanMetadata(overrides: Parameters<typeof makeMetadata>[0] = {}) {
  return makeMetadata({ implementationStartedAt: overrides.transitions?.[0]?.at, ...overrides });
}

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
            createdDate: "2026-01-01T00:00:00Z",
            kanban: makeKanbanMetadata({
              transitions: [
                { at: "2026-07-19T10:00:00Z", fromLane: "Intake", toLane: "Coding", reason: null },
              ],
            }),
            completedAt: "2026-07-20T10:00:00Z",
          }),
          makeTaskSummary({
            id: "T0002",
            statusText: "✅ Done",
            createdDate: "2026-01-01T00:00:00Z",
            kanban: makeKanbanMetadata({
              transitions: [
                { at: "2026-07-20T09:00:00Z", fromLane: "Intake", toLane: "Coding", reason: null },
              ],
            }),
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
            createdDate: "2026-01-01T00:00:00Z",
            kanban: makeKanbanMetadata({
              transitions: [
                { at: "2026-07-20T22:00:00Z", fromLane: "Intake", toLane: "Coding", reason: null },
              ],
            }),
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
    echartsMock.getOption.mockReturnValue({ dataZoom: [{ startValue: 0, endValue: 29 }] });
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

  it("renders daily velocity totals, execution-time summary, legend, and accessible bucket details by default", () => {
    render(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={vi.fn()} />);

    expect(screen.getByRole("dialog", { name: "Kanban analytics" })).toBeTruthy();
    expect(
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(["Velocity + Median Execution time", "Completed by type", "Completed by area"]);
    expect(screen.getByRole("button", { name: "Daily" })).toHaveAttribute("aria-pressed", "true");
    expectSummaryMetric("Completed", "3 tasks");
    expectSummaryMetric("Period", "Last 30 days", /June 22, 2026.*July 21, 2026/);
    expectSummaryMetric("Median execution time", "1440 min", "3 tickets · 0 excluded");
    expect(screen.getByText("E0007")).toBeTruthy();
    expect(screen.getByText("E0001")).toBeTruthy();
    expect(screen.getByTitle("E0007 — repohub-gui: 2 completed tasks")).toHaveTextContent("E0007");
    expect(screen.getByTitle("E0001 — harness-improvements: 1 completed task")).toHaveAttribute(
      "aria-label",
      "E0001 — harness-improvements: 1 completed task",
    );
    expect(
      screen.getByRole("button", {
        name: /2 tasks completed .* E0007 — repohub-gui 1, E0001 — harness-improvements 1.*7-day rolling median execution time \(this day and the six before\) 1440 min \(3 tickets, 0 excluded\)/,
      }),
    ).toBeTruthy();
  });

  it("changes only the area breakdown when switching epic and shares mode and period changes", () => {
    const classified = (area: string, completedAt: string) =>
      makeTaskSummary({
        statusText: "✅ Done",
        completedAt,
        kanban: makeMetadata({ classification: { workType: "feature", area } }),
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
    const velocityChart = screen.getByRole("img", { name: /^Velocity completion/ });
    echartsMock.setOption.mockClear();
    fireEvent.change(picker, { target: { value: "E0003" } });
    expect(byArea.getByText("cli")).toBeVisible();
    expect(byArea.queryByText("dashboard")).not.toBeInTheDocument();
    expect(byType.getByRole("img")).toBe(typeChart);
    expect(screen.getByRole("img", { name: /^Velocity completion/ })).toBe(velocityChart);
    expect(echartsMock.setOption).toHaveBeenCalledTimes(1);
    expectSummaryMetric("Completed", "3 tasks");

    fireEvent.click(screen.getByRole("button", { name: "Previous daily period" }));
    expect(picker).toHaveValue("E0003");
    expectSummaryMetric("Completed", "0 tasks");
    expect(byType.getByText("No completed tasks in this period.")).toBeVisible();
    expect(byArea.getByText("No completed tasks for this epic in this period.")).toBeVisible();
    expect(byType.queryByRole("img")).not.toBeInTheDocument();
    expect(byArea.queryByRole("img")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(picker).toHaveValue("E0003");
    expectSummaryMetric("Completed", "4 tasks");
    expect(byType.getByRole("list", { name: "Completed by type legend" })).toHaveTextContent("4");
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

  it("shows no area picker without workspace epics", () => {
    render(<KanbanVelocityDialog workspace={null} onClose={vi.fn()} />);
    const area = within(screen.getByRole("region", { name: "Completed by area" }));
    expect(area.queryByRole("combobox")).not.toBeInTheDocument();
    expect(area.getByText("No epics in this workspace.")).toBeVisible();
  });

  it("renders bucket median details at the five-sample display floor", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          slug: "repohub-gui",
          tasks: Array.from({ length: 5 }, (_, index) =>
            makeTaskSummary({
              id: `T10${index}`,
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: `2026-07-20T0${index}:00:00Z`,
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: `2026-07-21T0${index}:00:00Z`,
            }),
          ),
        }),
      ],
    });

    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);

    expect(
      screen.getByRole("button", {
        name: /5 tasks completed .* E0007 — repohub-gui 5.*rolling median execution time \(this day and the six before\) 1440 min \(5 tickets, 0 excluded\)/,
      }),
    ).toBeTruthy();
  });

  it.each(coverageVariants.flatMap((variant) => [4, 5].map((count) => ({ variant, count }))))(
    "renders decoded $variant coverage at the $count-sample boundary across Daily/Weekly/navigation",
    ({ count, variant }) => {
      const workspace = makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            tasks: [
              makeTaskSummary({ statusText: "✅ Done", completedAt: "2025-01-01T12:00:00Z" }),
              ...Array.from({ length: count }, () =>
                makeTaskSummary({
                  statusText: "✅ Done",
                  completedAt: "2026-07-21T10:00:00Z",
                  kanban: decodedCoverageMetadata(
                    { implementationStartedAt: "2026-07-21T09:00:00Z" },
                    variant,
                  ),
                }),
              ),
              makeTaskSummary({
                statusText: "✅ Done",
                completedAt: "2026-07-21T10:00:00Z",
                kanban: decodedCoverageMetadata({ implementationStartedAt: null }, variant),
              }),
            ],
          }),
        ],
      });
      const before = JSON.stringify(workspace);
      render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
      expectSummaryMetric("Completed", `${count + 1} tasks`);
      expectSummaryMetric("Median execution time", "60 min", `${count} tickets · 1 excluded`);
      const chart = screen.getByRole("img", {
        name: /Velocity completion and (7-day rolling )?median execution time chart/,
      });
      expect(chart).toHaveAttribute("data-execution-time-samples", String(count));
      expect(chart).toHaveAttribute("data-execution-time-excluded", "1");
      const bucket =
        count === 5
          ? /median execution time 60 min \(5 tickets, 1 ticket excluded\)/
          : /fewer than 5 tickets \(4 tickets, 1 ticket excluded\)/;
      expect(
        screen.getByRole("button", {
          name: new RegExp(
            `rolling median execution time .* 60 min \\(${count} tickets, 1 excluded\\)`,
          ),
        }),
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
      expect(screen.getByRole("button", { name: bucket })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: /Previous/ }));
      expect(screen.queryByRole("button", { name: bucket })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /Next/ }));
      expect(screen.getByRole("button", { name: bucket })).toBeTruthy();
      expect(JSON.stringify(workspace)).toBe(before);
    },
  );

  it("switches to weekly buckets without losing grouped totals or median samples", () => {
    render(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));

    expect(screen.getByRole("button", { name: "Weekly" })).toHaveAttribute("aria-pressed", "true");
    expectSummaryMetric("Completed", "3 tasks");
    expectSummaryMetric("Period", "Last 12 weeks", /July 26, 2026/);
    expectSummaryMetric("Median execution time", "1440 min", "3 tickets · 0 excluded");
    expect(screen.queryByText("Line: 7-day rolling median execution time")).toBeNull();
    expect(
      screen.getByRole("img", {
        name: /Velocity completion and (7-day rolling )?median execution time chart/,
      }),
    ).toHaveAttribute("data-latest-bucket-key", "2026-07-20");
    expect(
      screen.getByRole("button", {
        name: /3 tasks completed .* E0007 — repohub-gui 2, E0001 — harness-improvements 1.*median execution time unavailable — fewer than 5 tickets \(3 tickets, 0 tickets excluded\)/,
      }),
    ).toBeTruthy();
  });

  it("navigates Monthly history and empty windows, retains refresh zoom and clamps changed history", () => {
    const workspace = velocityWorkspace();
    workspace.epics[0].tasks.push(
      makeTaskSummary({ statusText: "✅ Done", completedAt: "2023-07-01T12:00:00" }),
    );
    const { rerender } = render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
    expect(screen.getByRole("button", { name: "Monthly" })).toHaveAttribute("aria-pressed", "true");
    expectSummaryMetric("Period", "Last 12 months", /August 1, 2025.*July 31, 2026/);
    expectSummaryMetric("Completed", "3 tasks");
    expectSummaryMetric("Median execution time", "1440 min", "3 tickets · 0 excluded");
    expect(screen.queryByText("Line: 7-day rolling median execution time")).toBeNull();
    const previous = screen.getByRole("button", { name: "Previous monthly period" });
    const next = screen.getByRole("button", { name: "Next monthly period" });
    expect(next).toBeDisabled();
    const handler = echartsMock.on.mock.calls.find(([event]) => event === "dataZoom")?.[1];
    echartsMock.getOption.mockReturnValue({ dataZoom: [{ startValue: 3, endValue: 8 }] });
    handler?.();
    rerender(<KanbanVelocityDialog workspace={{ ...workspace }} onClose={vi.fn()} />);
    expect(echartsMock.dispatchAction).toHaveBeenLastCalledWith({
      type: "dataZoom",
      startValue: 3,
      endValue: 8,
    });
    echartsMock.dispatchAction.mockClear();
    fireEvent.click(previous);
    expect(echartsMock.dispatchAction).not.toHaveBeenCalled();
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
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expectSummaryMetric("Period", "Last 12 weeks", /July 26, 2026/);
    fireEvent.click(screen.getByRole("button", { name: "Daily" }));
    expectSummaryMetric("Period", "Last 30 days", /July 21, 2026/);
  });

  it("navigates full windows, resets on mode switch and reopen, and never mutates workspace", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [
            makeTaskSummary({
              id: "older",
              statusText: "✅ Done",
              completedAt: "2026-06-21T23:59:59",
              kanban: makeMetadata({ implementationStartedAt: "2026-06-20T10:00:00Z" }),
            }),
            makeTaskSummary({
              id: "gap-boundary",
              statusText: "✅ Done",
              completedAt: "2026-01-01T12:00:00",
            }),
            makeTaskSummary({
              id: "weekly",
              statusText: "✅ Done",
              completedAt: "2026-05-03T23:59:59",
              kanban: makeMetadata({ implementationStartedAt: "2026-05-02T10:00:00Z" }),
            }),
          ],
        }),
      ],
    });
    const snapshot = JSON.stringify(workspace);
    const view = render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    const chart = () =>
      screen.getByRole("img", {
        name: /Velocity completion and (7-day rolling )?median execution time chart/,
      });
    expect(screen.getByRole("button", { name: "Next daily period" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous daily period" }));
    expect(chart()).toHaveAttribute("data-period-start", "2026-05-23");
    expect(chart()).toHaveAttribute("data-period-end", "2026-06-21");
    expectSummaryMetric("Period", "30-day period 1 window back", /May 23, 2026.*June 21, 2026/);
    expectSummaryMetric("Median execution time", /min/, "1 ticket · 0 excluded");
    fireEvent.click(screen.getByRole("button", { name: "Next daily period" }));
    expect(screen.getByRole("button", { name: "Next daily period" })).toBeDisabled();
    for (let index = 0; index < 3; index++)
      fireEvent.click(screen.getByRole("button", { name: "Previous daily period" }));
    expect(screen.getByRole("status")).toHaveTextContent("No completed tasks");
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(chart()).toHaveAttribute("data-period-offset", "0");
    expect(screen.getByRole("button", { name: "Next weekly period" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Previous weekly period" }));
    expect(chart()).toHaveAttribute("data-period-end", "2026-05-03");
    expect(screen.getByText(/12-week period 1 window back/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Daily" }));
    expect(chart()).toHaveAttribute("data-period-offset", "0");
    fireEvent.click(screen.getByRole("button", { name: "Previous daily period" }));
    view.unmount();
    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    expect(chart()).toHaveAttribute("data-period-offset", "0");
    expect(JSON.stringify(workspace)).toBe(snapshot);
  });

  it("resets chart zoom on period navigation but preserves it on workspace refresh", () => {
    const workspace = velocityWorkspace();
    workspace.epics[0].tasks.push(
      makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-01-01T12:00:00" }),
    );
    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    const handler = echartsMock.on.mock.calls.find(([event]) => event === "dataZoom")?.[1];
    echartsMock.getOption.mockReturnValue({ dataZoom: [{ startValue: 4, endValue: 10 }] });
    handler?.();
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
      const chart = screen.getByRole("img", {
        name: /Velocity completion and (7-day rolling )?median execution time chart/,
      });
      expect(chart).toHaveAttribute("data-period-offset", "3");
      const date = mode === "Daily" ? "2026-06-01T12:00:00" : "2026-04-01T12:00:00";
      rerender(<KanbanVelocityDialog workspace={withDate(date)} onClose={vi.fn()} />);
      expect(chart).toHaveAttribute("data-period-offset", "1");
      expect(previous).toBeDisabled();
      fireEvent.click(previous);
      fireEvent.click(screen.getByRole("button", { name: `Next ${mode.toLowerCase()} period` }));
      expect(chart).toHaveAttribute("data-period-offset", "0");
      rerender(<KanbanVelocityDialog workspace={makeWorkspaceSummary()} onClose={vi.fn()} />);
      expect(previous).toBeDisabled();
      rerender(
        <KanbanVelocityDialog workspace={withDate("2025-01-01T12:00:00")} onClose={vi.fn()} />,
      );
      expect(previous).toBeEnabled();
    },
  );

  it("refreshes an open dialog from updated workspace props", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <KanbanVelocityDialog workspace={makeWorkspaceSummary()} onClose={onClose} />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("No completed tasks");
    rerender(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={onClose} />);

    expectSummaryMetric("Period", "Last 30 days", /July 21, 2026/);
    expectSummaryMetric("Completed", "3 tasks");
    expectSummaryMetric("Median execution time", "1440 min", "3 tickets · 0 excluded");
    expect(
      screen.getByRole("button", {
        name: /2 tasks completed .* E0007 — repohub-gui 1, E0001 — harness-improvements 1/,
      }),
    ).toBeTruthy();
  });

  it("preserves the horizontal chart dataZoom range across refresh-like rerenders", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <KanbanVelocityDialog workspace={velocityWorkspace()} onClose={onClose} />,
    );
    const dataZoomHandler = echartsMock.on.mock.calls.find(
      ([eventName]) => eventName === "dataZoom",
    )?.[1];

    expect(dataZoomHandler).toEqual(expect.any(Function));
    echartsMock.getOption.mockReturnValue({ dataZoom: [{ startValue: 4, endValue: 10 }] });
    dataZoomHandler?.();

    rerender(<KanbanVelocityDialog workspace={velocityWorkspace()} onClose={onClose} />);

    expect(echartsMock.dispatchAction).toHaveBeenCalledWith({
      type: "dataZoom",
      startValue: 4,
      endValue: 10,
    });
    expect(echartsMock.init).toHaveBeenCalledTimes(3);
    expect(echartsMock.dispose).not.toHaveBeenCalled();
  });

  it("keeps the compact chart in the details region with accessible bucket details", () => {
    const { container } = render(
      <KanbanVelocityDialog workspace={velocityWorkspace()} onClose={vi.fn()} />,
    );

    const scrollRegion = screen.getByRole("region", { name: "Analytics charts" });
    expect(scrollRegion).toHaveClass("kanban-velocity-body");
    expect(scrollRegion).toHaveAttribute("tabindex", "0");
    expect(
      screen.queryByText("Scroll inside this panel to review the full chart and epic legend."),
    ).toBeNull();
    expect(
      screen.getByRole("img", {
        name: /Velocity completion and (7-day rolling )?median execution time chart/,
      }),
    ).toHaveAttribute("data-latest-bucket-key", "2026-07-21");
    expect(
      screen.getByRole("img", {
        name: /Velocity completion and (7-day rolling )?median execution time chart/,
      }),
    ).toHaveAttribute("data-execution-time-samples", "3");
    expect(container.querySelectorAll(".kanban-velocity-bucket-detail")).toHaveLength(30);
    expect(echartsMock.init).toHaveBeenCalledTimes(3);
    expect(echartsMock.setOption).toHaveBeenCalledWith(
      expect.objectContaining({
        dataZoom: [expect.objectContaining({ endValue: 29, type: "inside" })],
        series: expect.arrayContaining([
          expect.objectContaining({ name: "7-day rolling median execution time" }),
        ]),
      }),
      true,
    );
  });

  it("shows a truthful empty state while retaining range controls", () => {
    render(<KanbanVelocityDialog workspace={makeWorkspaceSummary()} onClose={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent(
      "No completed tasks with dated completion evidence were found",
    );
    expect(screen.getByRole("button", { name: "Daily" })).toBeTruthy();
    expectSummaryMetric("Period", "Last 30 days", /July 21, 2026/);
    expectSummaryMetric("Completed", "0 tasks");
    expectSummaryMetric("Median execution time", "Unavailable", "0 tickets · 0 excluded");
  });

  it.each(["Daily", "Weekly"])(
    "shows a truthful no-execution-time state in %s while retaining completion bars",
    (mode) => {
      const workspace = makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            id: "E0007",
            tasks: [
              makeTaskSummary({
                statusText: "✅ Done",
                createdDate: "2026-01-01T00:00:00Z",
                kanban: makeKanbanMetadata({
                  transitions: [
                    { at: "2026-07-21", fromLane: "Intake", toLane: "Coding", reason: null },
                  ],
                }),
                completedAt: "2026-07-21T10:00:00Z",
              }),
            ],
          }),
        ],
      });

      render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);

      fireEvent.click(screen.getByRole("button", { name: mode }));
      expectSummaryMetric("Completed", "1 task");
      expectSummaryMetric("Median execution time", "Unavailable", "0 tickets · 1 excluded");
      expect(screen.getByRole("button", { name: /1 task completed/ })).toBeTruthy();
      expect(screen.getByRole("status")).toHaveTextContent(
        `No eligible execution-time tickets were found for the completed tasks in this ${mode.toLowerCase()} range.`,
      );
      expect(screen.getByRole("dialog").textContent).not.toMatch(/\bsamples?\b/i);
      expect(
        screen.getByRole("img", {
          name: /Velocity completion and (7-day rolling )?median execution time chart/,
        }),
      ).toHaveAttribute("data-execution-time-samples", "0");
    },
  );

  it.each(["Daily", "Weekly"])(
    "keeps a singular range ticket median below the bucket floor in %s",
    (mode) => {
      const workspace = makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            tasks: [
              makeTaskSummary({
                statusText: "✅ Done",
                createdDate: "2026-01-01T00:00:00Z",
                kanban: makeKanbanMetadata({
                  transitions: [
                    {
                      at: "2026-07-20T10:00:00Z",
                      fromLane: "Intake",
                      toLane: "Coding",
                      reason: null,
                    },
                  ],
                }),
                completedAt: "2026-07-21T10:00:00Z",
              }),
            ],
          }),
        ],
      });
      render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: mode }));

      expectSummaryMetric("Completed", "1 task");
      expectSummaryMetric("Median execution time", "1440 min", "1 ticket · 0 excluded");
      expect(
        screen.getByRole("button", {
          name:
            mode === "Daily"
              ? /1 task completed .*rolling median execution time \(this day and the six before\) 1440 min \(1 ticket, 0 excluded\)/
              : /1 task completed .*median execution time unavailable — fewer than 5 tickets \(1 ticket, 0 tickets excluded\)/,
        }),
      ).toBeTruthy();
      expect(
        screen.getByRole("img", {
          name: /Velocity completion and (7-day rolling )?median execution time chart/,
        }),
      ).toHaveAttribute("data-execution-time-samples", "1");
      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).not.toMatch(/\bsamples?\b/i);
      for (const element of dialog.querySelectorAll("[aria-label], [title]")) {
        expect(
          `${element.getAttribute("aria-label")} ${element.getAttribute("title")}`,
        ).not.toMatch(/\bsamples?\b/i);
      }
    },
  );

  it.each(["Daily", "Weekly"])("keeps a zero-duration median available in %s", (mode) => {
    const workspace = velocityWorkspace();
    workspace.epics = [workspace.epics[0]];
    workspace.epics[0].tasks = [workspace.epics[0].tasks[0]];
    const task = workspace.epics[0].tasks[0];
    task.kanban!.implementationStartedAt = task.completedAt;
    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: mode }));
    expectSummaryMetric("Median execution time", "0 min", "1 ticket · 0 excluded");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("retains explicit empty summary values without a workspace", () => {
    render(<KanbanVelocityDialog workspace={null} onClose={vi.fn()} />);
    expectSummaryMetric("Completed", "0 tasks");
    expectSummaryMetric("Median execution time", "Unavailable", "0 tickets · 0 excluded");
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
              kanban: makeKanbanMetadata({ implementationStartedAt: null, transitions: [] }),
            }),
            makeTaskSummary({
              statusText: "✅ Done",
              completedAt: new Date(2026, 5, 20, 12).toISOString(),
              kanban: makeKanbanMetadata({
                implementationStartedAt: new Date(2026, 5, 20, 10).toISOString(),
                transitions: [],
              }),
            }),
          ],
        }),
      ],
    });
    render(<KanbanVelocityDialog workspace={workspace} onClose={vi.fn()} />);
    expect(screen.getByText("Line: 7-day rolling median execution time")).toBeTruthy();
    expect(screen.getByRole("status")).toHaveTextContent(
      "the rolling line uses earlier completions within its 7-day window",
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("median markers are omitted");
    expect(
      screen.getByRole("img", {
        name: "Velocity completion and 7-day rolling median execution time chart",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    expect(screen.queryByText("Line: 7-day rolling median execution time")).toBeNull();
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
