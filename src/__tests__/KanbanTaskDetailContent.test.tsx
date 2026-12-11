import { act, fireEvent, screen, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { describe, expect, it, vi } from "vitest";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import {
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

function detailCard(kanban = makeKanbanMetadata(), statusText = "🟡 In progress") {
  const task = makeTaskSummary({ kanban, statusText });
  return deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
}

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

function expectTaskFilesThenEvidenceBeforeRawDisclosure(container: HTMLElement) {
  const files = container.querySelectorAll(".kanban-task-files-section");
  expect(files).toHaveLength(1);
  const evidence = container.querySelectorAll(".kanban-detail-evidence-section");
  expect(evidence).toHaveLength(1);
  const children = Array.from(container.firstElementChild!.children);
  expect(children.at(-3)).toBe(files[0]);
  expect(children.at(-2)).toBe(evidence[0]);
  expect(children.at(-1)?.tagName).toBe("DETAILS");
  expect(children.at(-1)).toHaveClass("kanban-advanced-controls");
}

describe.each(["kanban", "cockpit"] as const)("%s shared Details", (mode) => {
  it("shows the neutral friction count and its accessible explanation", () => {
    const task = makeTaskSummary({ frictionEntryCount: 4 });
    const [card] = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics);
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const badge = screen.getByRole("note", { name: "4 friction entries recorded" });
    expect(badge).toHaveTextContent("friction · 4");
    expect(badge.className).toBe("kanban-badge neutral");
  });

  it.each([false, true])(
    "shows the complete brief without lengthening cards (native full text: %s)",
    (native) => {
      const goal = "Read the complete task goal with normal spacing. ".repeat(8) + "x".repeat(300);
      const task = makeTaskSummary({
        goalText: `Operator request:  ${native ? goal.slice(0, 220) + "…" : goal}`,
        ...(native
          ? {
              briefSources: {
                goalText: `Operator request:  ${goal}`,
                notesText: null,
                planGoalText: null,
                planSummaryText: null,
              },
            }
          : {}),
      });
      const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
      const { container } = renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      );
      expect(container.querySelector(".kanban-detail-lede")?.textContent).toBe(goal);
      expect(card.summary).toBe(`${goal.slice(0, 165).trimEnd()}…`);
      expect(card.summarySource).toBe("checklist Goal");
    },
  );

  it("shows the recorded change-size breakdown per merged PR and nothing for older tasks", () => {
    const counts = (files: number, added: number, removed: number) => ({
      files,
      linesAdded: added,
      linesRemoved: removed,
      charsAdded: added * 10,
      charsRemoved: removed * 10,
    });
    const changeSize = {
      schemaVersion: 1 as const,
      baseCommit: "a".repeat(40),
      mergeCommit: "b".repeat(40),
      rulesSource: "repo@bbbbbbbbbbbb:.pivan/change-size.json",
      rulesVersion: "1",
      fallback: { used: true, reason: "rules script: timed out" },
      truncated: false,
      totals: { headline: counts(3, 1200, 40), all: counts(4, 3200, 40) },
      categories: [
        {
          ...counts(3, 1200, 40),
          id: "production",
          label: "Production code",
          headline: true,
          languages: [
            { ...counts(2, 900, 30), language: "Rust" },
            { ...counts(1, 300, 10), language: "TypeScript" },
          ],
        },
        {
          ...counts(1, 2000, 0),
          id: "generated",
          label: "Lockfiles / generated",
          headline: false,
          languages: [{ ...counts(1, 2000, 0), language: "JSON" }],
        },
      ],
      renameCount: 1,
      binaryFiles: 0,
      measuredAt: "2026-12-10T12:00:00Z",
    };
    const pr = (number: number, extra = {}) => ({
      number,
      url: `https://github.com/o/r/pull/${number}`,
      state: "MERGED",
      ci: "success",
      taskLink: null,
      ...extra,
    });
    const card = detailCard(
      makeKanbanMetadata({
        repositories: [
          {
            name: "repohub-gui",
            baseBranch: "main",
            featureBranch: "e0007-test",
            deployTarget: null,
            pullRequests: [pr(7, { changeSize }), pr(8)],
          },
        ],
      }),
    );
    const { container } = renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const details = container.querySelectorAll(".change-size-details");
    expect(details).toHaveLength(1);
    const summary = details[0].querySelector("summary")!;
    expect(summary).toHaveTextContent(
      "Change size · 3 files · +1,200 / −40 lines · +12.0k / −400 chars",
    );
    expect(details[0]).not.toHaveAttribute("open");
    fireEvent.click(summary);
    const table = within(details[0] as HTMLElement).getByRole("table");
    expect(within(table).getByRole("columnheader", { name: "Lines" })).toBeVisible();
    expect(within(table).getByRole("columnheader", { name: "Characters" })).toHaveAttribute(
      "title",
      "Non-whitespace characters",
    );
    for (const [label, delta] of [
      [/Rust/, "+9.0k / −300"],
      [/^Total/, "+12.0k / −400"],
      [/Lockfiles/, "+20.0k / −0"],
    ] as const) {
      const row = within(table).getByRole("row", { name: label });
      expect(within(row).getByRole("cell", { name: delta })).toBeVisible();
    }
    expect(within(table).getByText("Not in total")).toBeVisible();
    expect(
      within(details[0] as HTMLElement).getByText(/fell back to defaults: rules script: timed out/),
    ).toBeVisible();
    expect(within(details[0] as HTMLElement).getByText(/1 renamed, counted once/)).toBeVisible();
  });
  it.each([0, 1, 2])("boxes each repository context record (%i repositories)", (count) => {
    const repositories = Array.from({ length: count }, (_, index) => ({
      name: `repository-${index}-${"long".repeat(30)}`,
      baseBranch: "main",
      featureBranch: `feature/${"branch".repeat(50)}`,
      deployTarget: null,
      pullRequests:
        index === 0 ? [] : [{ number: 123, url: null, state: "open", ci: null, taskLink: null }],
    }));
    const card = detailCard(makeKanbanMetadata({ repositories }));
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    if (count === 0) {
      expect(screen.queryByRole("list", { name: "Repository branch context" })).toBeNull();
      expect(screen.getByText("No repository execution records yet.")).toBeVisible();
      return;
    }
    const list = screen.getByRole("list", { name: "Repository branch context" });
    const records = within(list).getAllByRole("listitem");
    expect(records).toHaveLength(count);
    records.forEach((record, index) => {
      expect(record).toHaveClass("kanban-detail-field");
      expect(record).toHaveTextContent(repositories[index].name);
      expect(record).toHaveTextContent(repositories[index].featureBranch);
      expect(record).toHaveTextContent(`base main · ${index === 0 ? "no PR" : "1 PR"}`);
      expect(record).toHaveTextContent("Git status not yet scanned");
      expect(within(record).queryByRole("link")).toBeNull();
    });
  });
  it.each([
    [undefined, undefined, "Unknown", "Unknown"],
    [null, "Pi default/configured model — unresolved (no model)", "Unknown", "Unknown"],
    [
      "p/model.v2+(preview)/variant:latest",
      "q/model (App Settings default)",
      "p/model.v2+(preview)/variant:latest",
      "q/model",
    ],
    [
      "p/" + "long".repeat(80),
      "q/model (explicit Start override)",
      "p/" + "long".repeat(80),
      "q/model",
    ],
    ["p/model", "q/model(foo) (Pi current model)", "p/model", "q/model(foo)"],
    ["p/model", "q/model(foo)", "p/model", "q/model(foo)"],
    [null, "q/model (unrecognized diagnostic)", "Unknown", "Unknown"],
  ])(
    "projects clean models without mutating raw facts",
    (planner, execution, plannerText, executionText) => {
      const metadata = makeKanbanMetadata({ plannerModel: planner });
      metadata.scheduler = {
        runState: "running",
        runId: "models",
        attempt: 1,
        controller: null,
        taskPath: null,
        version: null,
        piSession: null,
        piSessionName: null,
        piSessionPath: null,
        continuationOf: null,
        executionModel: execution ?? null,
        sessionCostUsd: null,
        started: null,
        lastHeartbeat: null,
        pauseRequested: null,
        stopRequested: null,
        stopReason: null,
        lastOutcome: null,
      };
      const card = detailCard(metadata);
      renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      );
      const brief = screen.getByRole("heading", { name: "Task brief" }).closest("section")!;
      for (const [label, expected] of [
        ["Planner model", plannerText],
        ["Execution model", executionText],
      ]) {
        expect(
          within(brief).getByText(label!, { selector: "dt" }).nextElementSibling?.textContent,
        ).toBe(expected);
      }
      expect(metadata.scheduler?.executionModel).toBe(execution ?? null);
      const plannerField = within(brief).getByText("Planner model", {
        selector: "dt",
      }).parentElement!;
      const executionField = within(brief).getByText("Execution model", {
        selector: "dt",
      }).parentElement!;
      expect(plannerField.parentElement).toHaveClass("kanban-detail-summary-group");
      expect(executionField.parentElement).toBe(plannerField.parentElement);
      expect(plannerField.nextElementSibling).toBe(executionField);
    },
  );

  it("prefers longer values for surplus width without unbounded identifier growth", () => {
    const measureText = vi.fn((text: string) => ({ width: text.length * 10 }));
    const context = { font: "", measureText } as unknown as CanvasRenderingContext2D;
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
    try {
      const metadata = makeKanbanMetadata({
        plannerModel: "p/" + "long".repeat(200),
        createdWithPivanVersion: "0.5.3",
      });
      const { rerender } = renderWithProviders(
        <KanbanTaskDetailContent
          card={detailCard(metadata)}
          mode={mode}
          onOpenArtifact={vi.fn()}
        />,
      );
      const field = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;
      const growth = (label: string) =>
        Number(field(label).style.getPropertyValue("--detail-value-grow"));
      expect(growth("Planner model")).toBeGreaterThan(growth("Created with Pivan"));
      expect(growth("Planner model")).toBeLessThanOrEqual(320);
      expect(field("Planner model")).toHaveTextContent(metadata.plannerModel!);
      rerender(
        <KanbanTaskDetailContent
          card={detailCard(makeKanbanMetadata({ plannerModel: "p/x" }))}
          mode={mode}
          onOpenArtifact={vi.fn()}
        />,
      );
      expect(growth("Planner model")).toBe(1);
      expect(measureText).toHaveBeenCalled();
    } finally {
      getContext.mockRestore();
    }
  });

  it("groups the final four General info fields separately from the full-width metadata", () => {
    renderWithProviders(
      <KanbanTaskDetailContent card={detailCard()} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const general = screen.getByRole("heading", { name: "General info" }).closest("section")!;
    const groups = general.querySelectorAll("dl.kanban-detail-compact-group");
    expect(groups).toHaveLength(1);
    expect(Array.from(groups[0].querySelectorAll("dt"), (dt) => dt.textContent)).toEqual([
      "Last updated",
      "Run ID",
      "Created with Pivan",
      "Implemented with Pivan",
    ]);
    const metadata = general.querySelector("dl.kanban-detail-metadata-grid")!;
    expect(Array.from(metadata.querySelectorAll("dt"), (dt) => dt.textContent)).toEqual([
      "Last outcome",
      "AI session",
    ]);
    expect(within(general).getByText("AI session", { selector: "dt" }).parentElement).toHaveClass(
      "kanban-detail-field-wide",
    );
    expect(within(general).queryByText("Evidence")).toBeNull();
    expect(metadata.nextElementSibling).toBe(groups[0].parentElement);
    expect(groups[0].parentElement).toHaveClass("kanban-detail-box-scroller");
    expect(screen.queryByRole("group", { name: "Run and version fields" })).toBeNull();
  });

  it("exposes only an overflowing box group as a focusable named scroll region", () => {
    const observers: Array<() => void> = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
      },
    );
    const clientWidth = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    const scrollWidth = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(300);
    try {
      renderWithProviders(
        <KanbanTaskDetailContent card={detailCard()} mode={mode} onOpenArtifact={vi.fn()} />,
      );
      expect(screen.queryByRole("group", { name: "Task summary fields" })).toBeNull();
      scrollWidth.mockReturnValue(580);
      act(() => observers.forEach((notify) => notify()));
      const summary = screen.getByRole("group", { name: "Task summary fields" });
      expect(summary).toHaveAttribute("tabindex", "0");
      expect(summary.querySelectorAll("dt")).toHaveLength(10);
      scrollWidth.mockReturnValue(300);
      act(() => observers.forEach((notify) => notify()));
      expect(screen.queryByRole("group", { name: "Task summary fields" })).toBeNull();
    } finally {
      clientWidth.mockRestore();
      scrollWidth.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it.each([undefined, null, "2.7.0", "2.7.0-preview+" + "x".repeat(250)])(
    "shows truthful version provenance %s with resources adjacent to context",
    (version) => {
      const card = detailCard(
        makeKanbanMetadata({
          createdWithPivanVersion: version,
          firstImplementationPivanVersion: version,
        }),
      );
      renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      );
      const general = screen.getByRole("heading", { name: "General info" }).closest("section")!;
      for (const label of ["Created with Pivan", "Implemented with Pivan"]) {
        expect(
          within(general).getByText(label, { selector: "dt" }).nextElementSibling?.textContent,
        ).toBe(version ?? "Unknown");
      }
      expect(Array.from(general.querySelectorAll("dt"), (dt) => dt.textContent).slice(-4)).toEqual([
        "Last updated",
        "Run ID",
        "Created with Pivan",
        "Implemented with Pivan",
      ]);
      for (const label of [
        "Planner model",
        "Execution model",
        "Created with Pivan",
        "Implemented with Pivan",
      ]) {
        expect(screen.getAllByText(label, { selector: "dt" })).toHaveLength(1);
      }
      expect(screen.queryByRole("heading", { name: "Operator next step" })).toBeNull();
      const resources = screen.getByRole("region", { name: "Task resources" });
      expect(general.nextElementSibling).toBe(resources);
      expect(resources.nextElementSibling).toBe(
        screen.getByRole("region", { name: "Workspace and branch context" }),
      );
      expect(
        screen.getByRole("button", { name: "Refresh workspace Git context" }),
      ).toBeInTheDocument();
    },
  );

  it.each([
    {
      name: "missing metadata",
      status: "🟡 Not started",
      runState: null,
      cost: null,
      start: null,
      end: null,
      values: ["not recorded", "not recorded", ""],
    },
    {
      name: "running with recorded costs",
      status: "🟡 In progress",
      runState: "running",
      cost: 0.004321,
      start: "2020-01-01T09:00:00Z",
      end: null,
      values: ["$0.004321", "$0.004321", ""],
    },
    {
      name: "completed with duration and stale running state",
      status: "✅ Done",
      runState: "running",
      cost: 1.25,
      start: "2020-01-01T09:00:00Z",
      end: "2020-01-01T09:12:00Z",
      values: ["$1.25", "$1.25", "12 min"],
    },
    {
      name: "completed with long duration",
      status: "✅ Done",
      runState: "succeeded",
      cost: 1.25,
      start: "2020-01-01T09:00:00Z",
      end: "2020-01-02T01:31:00Z",
      values: ["$1.25", "$1.25", "16 h 31 min"],
    },
    {
      name: "interrupted without a start",
      status: "🟡 In progress",
      runState: "timeout",
      cost: null,
      start: null,
      end: "2020-01-01T09:12:00Z",
      values: ["not recorded", "not recorded", ""],
    },
  ] as const)(
    "keeps unique ordered indicators inside Task brief: $name",
    ({ status, runState, cost, start, end, values }) => {
      const task = makeTaskSummary({
        statusText: status,
        completedAt: end,
        kanban:
          runState === null
            ? null
            : makeKanbanMetadata({
                classification: { workType: "Fix · accessibility", area: "Kanban & Cockpit" },
                planningSessionCostUsd: cost,
                implementationStartedAt: start,
                handoffNextAction: "Inspect the task evidence.",
                scheduler: {
                  runState,
                  runId: "indicator-fixture",
                  attempt: 1,
                  sessionCostUsd: cost,
                  controller: null,
                  taskPath: null,
                  version: null,
                  piSession: null,
                  piSessionPath: null,
                  piSessionName: null,
                  continuationOf: null,
                  executionModel: "fixture model",
                  started: null,
                  lastHeartbeat: null,
                  pauseRequested: null,
                  stopRequested: null,
                  stopReason: null,
                  lastOutcome: null,
                },
              }),
      });
      const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
      const { container } = renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      );
      const brief = screen.getByRole("heading", { name: "Task brief" }).closest("section")!;
      const nextStep = screen.getByRole("heading", { name: "General info" }).closest("section")!;
      const groups = container.querySelectorAll(".kanban-detail-summary-group");
      expect(groups).toHaveLength(1);
      const group = groups[0];
      expect(brief).toContainElement(group as HTMLElement);
      expect(nextStep.querySelector(".kanban-detail-summary-group")).toBeNull();
      expect(group.tagName).toBe("DL");
      expect(brief.nextElementSibling).toHaveClass("kanban-pr-ci-section");
      expectTaskFilesThenEvidenceBeforeRawDisclosure(container);
      const fields = Array.from(group.children);
      const starts = group.querySelectorAll(".kanban-detail-summary-second-row-start");
      expect(starts).toHaveLength(1);
      const split = fields.indexOf(starts[0]);
      const labelsFor = (row: Element[]) =>
        row.map((field) => field.querySelector("dt")?.textContent);
      expect(labelsFor(fields.slice(0, split))).toEqual([
        "Status",
        "Progress",
        "Lane",
        "Planning cost",
        ...(runState === null ? [] : ["Impl. Cost"]),
      ]);
      expect(labelsFor(fields.slice(split))).toEqual([
        ...(runState === null ? ["Impl. Cost"] : []),
        "Execution",
        "Planner model",
        "Execution model",
        ...(runState === null ? [] : ["Type", "Area"]),
      ]);
      if (runState !== null) {
        expect(
          within(group as HTMLElement).getByText("Type", { selector: "dt" }).nextElementSibling
            ?.textContent,
        ).toBe("Fix · accessibility");
        expect(
          within(group as HTMLElement).getByText("Area", { selector: "dt" }).nextElementSibling
            ?.textContent,
        ).toBe("Kanban & Cockpit");
      }
      expect(screen.queryByText("Run state", { selector: "dt" })).toBeNull();
      expect(task.kanban?.scheduler?.runState ?? null).toBe(runState);
      const labels = ["Planning cost", "Impl. Cost", "Execution"];
      for (const [index, label] of labels.entries()) {
        const fields = screen.getAllByText(label, { selector: "dt" });
        expect(fields).toHaveLength(1);
        expect(fields[0].nextElementSibling?.tagName).toBe("DD");
        expect(fields[0].nextElementSibling?.textContent).toBe(values[index]);
      }
      expect(within(nextStep).queryByText("Execution model", { selector: "dt" })).toBeNull();
      if (runState !== null) {
        expect(nextStep.querySelector(".kanban-detail-value")).toHaveTextContent(
          "Inspect the task evidence.",
        );
      }
      expect(screen.getByRole("button", { name: "Checklist" })).toBeInTheDocument();
      expect(screen.getByRole("region", { name: "PR/CI section" })).toBeInTheDocument();
    },
  );

  it.each([
    ["explicit metadata", "Inspect the task evidence."],
    ["explicit empty string", ""],
    ["null handoff", null],
    ["absent metadata", undefined],
  ] as const)(
    "uses neutral metadata treatment with unchanged value semantics: %s",
    (_name, value) => {
      const task = makeTaskSummary({
        kanban: value === undefined ? null : makeKanbanMetadata({ handoffNextAction: value }),
      });
      const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
      const fallback = card.nextAction;
      if (value !== null && value !== undefined) card.nextAction = "Lower-priority card action.";
      renderWithProviders(
        <KanbanTaskDetailContent
          card={card}
          mode={mode}
          onOpenArtifact={vi.fn()}
          dispatcherError="Fixture dispatcher error."
        />,
      );
      const section = screen.getByRole("heading", { name: "General info" }).closest("section")!;
      const nextAction = section.querySelector("p")!;
      expect(nextAction).toHaveClass("kanban-detail-field", "kanban-detail-value");
      expect(nextAction).not.toHaveClass("kanban-next-action-callout");
      expect(nextAction.textContent).toBe(value ?? fallback);
      expect(nextAction.nextElementSibling).toHaveClass("kanban-detail-metadata-grid");
      expect(within(section).getByText("Fixture dispatcher error.")).toHaveClass(
        "kanban-error-text",
      );
      expect(screen.getByRole("button", { name: "Checklist" })).toBeEnabled();
    },
  );

  it.each(["🟡 In progress", "✅ Done"])(
    "preserves the full long next action in General info for %s",
    (statusText) => {
      const nextAction =
        "Inspect the long next step without board-card truncation. ".repeat(20) + "x".repeat(300);
      const card = detailCard(makeKanbanMetadata({ handoffNextAction: nextAction }), statusText);
      renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      );
      const nextStep = screen.getByRole("heading", { name: "General info" }).closest("section")!;
      expect(nextStep.querySelector(".kanban-detail-value")?.textContent).toBe(nextAction);
      expect(card.nextAction).toBe(nextAction);
      expect(card.tooltip).toBe("Open task details.");
    },
  );

  it("retains long status text and all eight fields when costs and duration are unavailable", () => {
    const statusText = "🟡 In progress — inspecting a particularly long task status description";
    const task = makeTaskSummary({ statusText, kanban: null });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    const { container } = renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const brief = container.querySelector(".kanban-task-brief")!;
    expect(brief.querySelectorAll(".kanban-detail-field")).toHaveLength(8);
    expect(within(brief as HTMLElement).getByText(statusText, { selector: "dd" })).toBeVisible();
    expect(
      within(brief as HTMLElement).getAllByText("not recorded", { selector: "dd" }),
    ).toHaveLength(2);
    expect(
      within(brief as HTMLElement).getByText("Execution", { selector: "dt" }).nextElementSibling
        ?.textContent,
    ).toBe("");
    expect(brief.querySelectorAll("dl")).toHaveLength(1);
    expect(brief.nextElementSibling).toHaveClass("kanban-pr-ci-section");
    expectTaskFilesThenEvidenceBeforeRawDisclosure(container);
  });

  it.each([
    ["empty metadata", makeKanbanMetadata()],
    ["absent metadata", null],
  ])("starts raw history collapsed and reveals the existing fallback for %s", (_label, kanban) => {
    const task = makeTaskSummary({ kanban });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const summary = screen.getByText("Raw transitions and warnings");
    const disclosure = summary.closest("details")!;
    expect(disclosure.open).toBe(false);
    expect(disclosure).not.toHaveAttribute("open");
    expect(summary).toBeVisible();
    expect(within(disclosure).getByText("No raw transition history yet.")).not.toBeVisible();
    fireEvent.click(summary);
    expect(disclosure.open).toBe(true);
    expect(within(disclosure).getByText("No raw transition history yet.")).toBeVisible();
    expect(disclosure.querySelector(".warning")).toBeNull();
  });

  it("orders Task files then Evidence above Raw transitions and warnings", () => {
    const task = makeTaskSummary();
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    const { container } = renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    const topLevel = Array.from(
      container.firstElementChild!.children,
      (element) => element.querySelector("h3, summary")?.textContent,
    );
    expect(topLevel).toEqual([
      "Task brief",
      "PR/CI",
      "General info",
      "Task resources",
      "Workspace and branch context",
      "Task files",
      "Evidence",
      "Raw transitions and warnings",
    ]);
    expectTaskFilesThenEvidenceBeforeRawDisclosure(container);
  });

  const evidenceRows = () =>
    within(screen.getByRole("list", { name: "Evidence items" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent);

  it.each([
    ["A.; B\nC; D", ["A.", "B", "C", "D"]],
    ["; first;  \n\n second ;\r\nthird\n", ["first", "second", "third"]],
    ["One note without a separator; ", ["One note without a separator"]],
    ["Version 1.7.0;no space keeps one row", ["Version 1.7.0;no space keeps one row"]],
  ])("shows evidence %j as one verbatim row per item", (handoffEvidence, rows) => {
    const card = detailCard(makeKanbanMetadata({ handoffEvidence }));
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(evidenceRows()).toEqual(rows);
    const list = screen.getByRole("list", { name: "Evidence items" });
    expect(list).toHaveClass("kanban-detail-field");
    expect(list.closest("section")).toHaveClass("kanban-detail-evidence-section");
    expect(list.querySelector("dt")).toBeNull();
  });

  it.each([
    ["Session finished: needs operator review.", "Session finished: needs operator review."],
    [null, "No explicit evidence recorded yet."],
  ])("falls back to one muted row without handoff evidence (outcome %j)", (outcome, row) => {
    const metadata = makeKanbanMetadata({
      handoffEvidence: null,
      scheduler: {
        runState: "needs-operator",
        runId: "workflow-evidence",
        attempt: 1,
        piSession: null,
        piSessionPath: null,
        controller: null,
        taskPath: null,
        version: null,
        piSessionName: null,
        continuationOf: null,
        executionModel: null,
        sessionCostUsd: null,
        started: null,
        lastHeartbeat: null,
        pauseRequested: null,
        stopRequested: null,
        stopReason: null,
        lastOutcome: outcome,
      },
    });
    renderWithProviders(
      <KanbanTaskDetailContent card={detailCard(metadata)} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(evidenceRows()).toEqual([row]);
    expect(
      within(screen.getByRole("list", { name: "Evidence items" })).getByRole("listitem"),
    ).toHaveClass("kanban-branch-muted");
  });

  it("shows the empty evidence row for tasks without Kanban metadata", () => {
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([makeTaskSummary()]).epics)[0];
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(evidenceRows()).toEqual(["No explicit evidence recorded yet."]);
  });

  it("opens each Task files artifact from the moved section in both modes", () => {
    const task = makeTaskSummary({ hasTechSpec: true, kanban: makeKanbanMetadata() });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    const onOpenArtifact = vi.fn();
    const { container } = renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={onOpenArtifact} />,
    );
    const files = container.querySelector(".kanban-task-files-section") as HTMLElement;
    for (const name of ["Checklist", "Plan", "Trace", "Tech Spec", "kanban.json"]) {
      fireEvent.click(within(files).getByRole("button", { name }));
    }
    expect(onOpenArtifact.mock.calls.map(([, fileName]) => fileName)).toEqual([
      "checklist.md",
      "plan.md",
      "trace.md",
      "tech-spec.md",
      "kanban.json",
    ]);
    expect(onOpenArtifact.mock.calls.every(([opened]) => opened === task)).toBe(true);
  });

  it("starts populated history collapsed and preserves explicit toggles across same-task updates", () => {
    const metadata = makeKanbanMetadata({
      transitions: [
        {
          at: "2026-10-12T14:00:00Z",
          fromLane: "Implementation",
          toLane: "QA",
          reason: "Ready for smoke.",
        },
        {
          at: "2026-10-12T14:01:00Z",
          phase: "qa",
          fromLane: null,
          toLane: null,
          reason: null,
          evidence: "Focused checks passed.",
        },
      ],
      warnings: ["Recorded branch differs from scan.", "Local evidence retained."],
    });
    const props = { card: detailCard(metadata), mode, onOpenArtifact: vi.fn() };
    const { rerender } = renderWithProviders(<KanbanTaskDetailContent {...props} />);
    const summary = screen.getByText("Raw transitions and warnings");
    const disclosure = summary.closest("details")!;
    const assertContent = () => {
      expect(
        within(disclosure)
          .getAllByRole("listitem")
          .map((item) => item.textContent),
      ).toEqual([
        "2026-10-12T14:00:00Z — Implementation → Validation — Ready for smoke.",
        "2026-10-12T14:01:00Z — qa — Focused checks passed.",
        "Recorded branch differs from scan.",
        "Local evidence retained.",
      ]);
      expect(within(disclosure).queryByText("No raw transition history yet.")).toBeNull();
    };
    expect(disclosure.open).toBe(false);
    expect(disclosure).not.toHaveAttribute("open");
    expect(summary).toBeVisible();
    expect(within(disclosure).getByText("Recorded branch differs from scan.")).not.toBeVisible();
    expect(within(disclosure).getByText(/Ready for smoke\./)).not.toBeVisible();
    fireEvent.click(summary);
    expect(disclosure.open).toBe(true);
    assertContent();
    expect(within(disclosure).getByText("Recorded branch differs from scan.")).toBeVisible();

    rerender(
      <KanbanTaskDetailContent
        {...props}
        card={detailCard({ ...metadata, handoffNextAction: "Updated while expanded." })}
      />,
    );
    expect(screen.getByText("Raw transitions and warnings").closest("details")).toBe(disclosure);
    expect(disclosure.open).toBe(true);
    assertContent();
    expect(within(disclosure).getByText("Recorded branch differs from scan.")).toBeVisible();
    fireEvent.click(summary);
    expect(disclosure.open).toBe(false);
    expect(within(disclosure).getByText("Recorded branch differs from scan.")).not.toBeVisible();

    rerender(
      <KanbanTaskDetailContent
        {...props}
        card={detailCard({ ...metadata, handoffNextAction: "Updated same-task handoff." })}
      />,
    );
    expect(screen.getByText("Raw transitions and warnings").closest("details")).toBe(disclosure);
    expect(disclosure.open).toBe(false);
    fireEvent.click(summary);
    expect(disclosure.open).toBe(true);
    assertContent();
    expect(within(disclosure).getByText("Recorded branch differs from scan.")).toBeVisible();
  });

  it.each(["🟡 Not started", "✅ Done", "🔴 Blocked", "🔵 Research"])(
    "does not offer proposal Review for %s",
    (statusText) => {
      renderWithProviders(
        <KanbanTaskDetailContent
          card={detailCard(makeKanbanMetadata(), statusText)}
          mode={mode}
          onOpenArtifact={vi.fn()}
        />,
      );
      expect(screen.queryByRole("button", { name: "Review proposal" })).toBeNull();
    },
  );

  it("keeps unsupported proposals read-only without Review", () => {
    renderWithProviders(
      <KanbanTaskDetailContent
        card={detailCard(makeKanbanMetadata({ warnings: ["Unsupported schema3"] }), "🔵 Proposed")}
        mode={mode}
        onOpenArtifact={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Review proposal" })).toBeNull();
  });
  it.each(["🟡 Not started", "🟡 In progress", "✅ Done"])(
    "has no successor panel or native side effects across updates and selections for %s",
    async (statusText) => {
      vi.useFakeTimers();
      vi.mocked(invoke).mockReset();
      vi.mocked(invoke).mockImplementation(async (command) => {
        if (command.startsWith("task_successor") || command.startsWith("task_chain"))
          throw new Error("Unsupported successor capability");
        return [];
      });
      const onOpenArtifact = vi.fn();
      const task = makeTaskSummary({
        statusText,
        kanban: makeKanbanMetadata({ successor: "epics/E0001-test/T0002-next" }),
      });
      const candidate = makeTaskSummary({
        id: "T0002",
        path: "/ws/epics/E0001-test/T0002-next",
        statusText: "🟡 Not started",
      });
      const summary = makePivanWorkspaceWithTasks([task, candidate], { root: "/ws" });
      const card = deriveKanbanCards(summary.epics)[0];
      const { store, rerender, unmount, container } = renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={onOpenArtifact} />,
      );
      const assertDetails = () => {
        expect(screen.queryByRole("region", { name: "Automatic successor" })).toBeNull();
        expect(screen.queryByLabelText("Successor task")).toBeNull();
        expect(
          screen.queryByText(
            /Authorize successor|Refresh handoff|Revoke successor|Checking successor availability|Unsupported successor capability/,
          ),
        ).toBeNull();
        expect(container.querySelector(".kanban-successor-input")).toBeNull();
        expect(screen.getByText("Task brief")).toBeInTheDocument();
        expect(screen.getByText("Task files")).toBeInTheDocument();
        expect(screen.getByRole("region", { name: "PR/CI section" })).toBeInTheDocument();
        expectTaskFilesThenEvidenceBeforeRawDisclosure(container);
        expect(
          vi
            .mocked(invoke)
            .mock.calls.filter(
              ([command]) =>
                command.startsWith("task_successor") || command.startsWith("task_chain"),
            ),
        ).toEqual([]);
      };
      try {
        assertDetails();
        for (const tasks of [[task], [task, candidate], [candidate], []]) {
          act(() =>
            store.dispatch(summaryRefreshed(makePivanWorkspaceWithTasks(tasks, { root: "/ws" }))),
          );
          await act(() => vi.advanceTimersByTimeAsync(1000));
          assertDetails();
        }
        rerender(
          <KanbanTaskDetailContent
            card={deriveKanbanCards(summary.epics)[1]}
            mode={mode}
            onOpenArtifact={onOpenArtifact}
          />,
        );
        act(() =>
          store.dispatch(summaryRefreshed(makePivanWorkspaceWithTasks([], { root: "/other" }))),
        );
        await act(() => vi.advanceTimersByTimeAsync(1000));
        assertDetails();
        fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
        expect(onOpenArtifact).toHaveBeenCalledWith(candidate, "checklist.md");
      } finally {
        unmount();
        vi.useRealTimers();
      }
    },
  );
  it.each([
    ["Intake", "🟡 Not started"],
    ["Done", "✅ Done"],
  ] as const)(
    "omits Start and Done noise in %s while retaining real gates and warnings",
    (lane, status) => {
      const card = detailCard(
        makeKanbanMetadata({
          currentLane: lane,
          guardrails: [makeKanbanGuardrail({ label: "Tests", checked: false, status: "failed" })],
          warnings: ["Completion evidence warning."],
        }),
        status,
      );
      renderWithProviders(
        <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      );

      expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
      expect(document.querySelector(".kanban-detail-actions:empty")).toBeNull();
      expect(screen.queryByLabelText("Current blockers and gates")).toBeNull();
      const observations = screen.getByLabelText("Engineering observations");
      expect(within(observations).getByText("Tests: failed")).toBeDefined();
      expect(screen.getByText("Completion evidence warning.")).toBeDefined();
    },
  );

  it("keeps actionable gates distinct from ordinary next-action metadata", () => {
    const card = detailCard(makeKanbanMetadata({ autonomyLevel: "A0" }));
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(screen.getByLabelText("Current blockers and gates")).toHaveClass("warning");
    expect(
      within(screen.getByLabelText("Current blockers and gates")).getByText(
        "Autonomy level must be A1 or higher.",
      ),
    ).toBeVisible();
    const section = screen.getByRole("heading", { name: "General info" }).closest("section")!;
    expect(section.querySelector(".kanban-detail-value")).not.toHaveClass("warning");
  });

  it("retains progress signals and next-action data for Done cards", () => {
    const task = makeTaskSummary({
      progressPercent: 75,
      kanban: makeKanbanMetadata({
        currentLane: "Done",
        handoffNextAction: "Review close evidence.",
      }),
    });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    const { container } = renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(
      container.querySelector(".kanban-card-overlays .kanban-progress-badge")?.textContent,
    ).toBe("75%");
    expect(screen.getAllByText("Review close evidence.").length).toBeGreaterThan(0);
  });

  it("omits Start for tasks without policy or session callbacks", () => {
    const task = makeTaskSummary({ kanban: null, statusText: "🟡 Not started" });
    const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume task run" })).toBeNull();
    expect(document.querySelector(".kanban-detail-actions:empty")).toBeNull();
  });

  it("preserves Resume invocation, saving visibility and error feedback", () => {
    const card = detailCard(
      makeKanbanMetadata({
        scheduler: {
          runState: "running",
          runId: "workflow-resume",
          attempt: 1,
          piSession: "recorded-session cockpit:9",
          piSessionPath: "/fixture/session.jsonl",
          controller: null,
          taskPath: null,
          version: null,
          piSessionName: null,
          continuationOf: null,
          executionModel: null,
          sessionCostUsd: null,
          started: null,
          lastHeartbeat: null,
          pauseRequested: null,
          stopRequested: null,
          stopReason: null,
          lastOutcome: null,
        },
      }),
    );
    const onResumeDispatcher = vi.fn();
    const props = {
      card,
      mode,
      onOpenArtifact: vi.fn(),
      onResumeDispatcher,
      localResumeSessionPath: "/fixture/session.jsonl",
    };
    const { rerender } = renderWithProviders(<KanbanTaskDetailContent {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Resume task run" }));
    expect(onResumeDispatcher).toHaveBeenCalledWith(card.task);
    rerender(<KanbanTaskDetailContent {...props} dispatcherSaving />);
    expect(screen.queryByRole("button", { name: "Resume task run" })).toBeNull();
    rerender(
      <KanbanTaskDetailContent {...props} dispatcherError="Resume failed: session unavailable." />,
    );
    expect(screen.getByRole("button", { name: "Resume task run" })).toBeEnabled();
    expect(screen.getByText("Resume failed: session unavailable.")).toHaveClass(
      "kanban-error-text",
    );
  });
});
