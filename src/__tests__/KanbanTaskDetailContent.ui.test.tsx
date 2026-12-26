import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { summaryRefreshed, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import type { KanbanChangeSize } from "../shared/kanban";
import type { TaskSummary } from "../types";
import {
  makeKanbanGuardrail,
  makeKanbanMetadata,
  makeKanbanScheduler,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories";
import { renderWithProviders } from "./test-utils";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);

const path = "/fixture/session.jsonl";
const repository = {
  name: "repohub-gui",
  baseBranch: "main",
  featureBranch: "fixture-change",
  deployTarget: null,
};
const pr = { number: 7, url: null, state: "MERGED", ci: "success", taskLink: null };
const field = (label: string) => screen.getByText(label, { selector: "dt" }).parentElement!;
const section = (title: string) =>
  title === "Task brief"
    ? screen.getByRole("region", { name: title })
    : screen.getByRole("heading", { name: title }).closest("section")!;

function cardFor(task: Partial<TaskSummary> = {}) {
  return deriveKanbanCards(
    makePivanWorkspaceWithTasks([makeTaskSummary({ kanban: makeKanbanMetadata(), ...task })]).epics,
  )[0];
}

function renderDetails(props: Partial<React.ComponentProps<typeof KanbanTaskDetailContent>> = {}) {
  return renderWithProviders(
    <KanbanTaskDetailContent card={cardFor()} onOpenArtifact={vi.fn()} {...props} />,
  );
}

it.each(["kanban", "cockpit"] as const)(
  "labels the %s surface and sends Task files to its host",
  (mode) => {
    const card = cardFor({ hasTechSpec: true, hasReview: true, statusText: "✅ Done" });
    const onOpenArtifact = vi.fn();
    renderDetails({ card, mode, onOpenArtifact });
    expect(screen.getByLabelText(new RegExp(`^${mode} task detail content$`, "i"))).toBeVisible();
    for (const [button, file] of Object.entries({
      Checklist: "checklist.md",
      Plan: "plan.md",
      Trace: "trace.md",
      "Tech Spec": "tech-spec.md",
      Review: "review.md",
      "kanban.json": "kanban.json",
    })) {
      fireEvent.click(within(section("Task files")).getByRole("button", { name: button }));
      expect(onOpenArtifact).toHaveBeenLastCalledWith(card.task, file);
      expect(onOpenArtifact.mock.calls.at(-1)?.[0]).toBe(card.task);
    }
    expect(onOpenArtifact).toHaveBeenCalledTimes(6);
    const files = within(section("Task files"));
    const review = files.getByRole("button", { name: "Review" });
    expect(review.previousElementSibling).toBe(files.getByRole("button", { name: "Tech Spec" }));
    expect(review.nextElementSibling).toBe(files.getByRole("button", { name: "kanban.json" }));
  },
);

it.each([
  ["✅ Done", "done", true],
  ["❌ Cancelled", "cancelled", true],
  ["❌ Cancelled", "done", false],
  ["✅ Done", "cancelled", false],
  ["🟡 In progress", "done", false],
] as const)(
  "shows Result only for a matching handoff: %s / %s",
  async (statusText, marker, visible) => {
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === "read_task_sessions"
        ? {
            rows: [],
            reviewed: "no",
            extraFixes: false,
            handoff: `## Task handoff <!-- pivan-task-handoff: ${marker} -->\n\n**Worker headline.**\n\n| Total | Checks |\n| --- | --- |\n| 2 | 1 |\n\n<!-- pivan-needs-you -->\n**Needs you:** Nothing.\n\n## Outside\nOther text.`,
          }
        : null,
    );
    try {
      renderDetails({ card: cardFor({ statusText }) });
      await screen.findByText("No sessions recorded.");
      const result = screen.queryByRole("region", { name: "Result" });
      if (!visible) {
        expect(result).toBeNull();
        return;
      }
      expect(result).toBeVisible();
      const body = within(result!);
      expect(body.getByText("Worker headline.")).toBeVisible();
      expect(body.getByRole("table")).toBeVisible();
      expect(body.getByText("Needs you:")).toBeVisible();
      expect(result).not.toHaveTextContent(/pivan-needs-you|Other text/);
    } finally {
      vi.mocked(invoke).mockImplementation(async () => null);
    }
  },
);

it.each(["kanban", "cockpit"] as const)("opens the recorded indicators in %s", (mode) => {
  const card = cardFor({
    statusText: "✅ Done",
    reviewVerdict: "followUp",
    frictionCount: 2,
    unprocessedFrictionCount: 1,
  });
  const onOpenArtifact = vi.fn();
  const onOpenIndicator = mode === "cockpit" ? vi.fn(() => true) : undefined;
  renderDetails({ card, mode, onOpenArtifact, onOpenIndicator });
  const indicators = within(screen.getByRole("region", { name: "Indicators" }));
  fireEvent.click(indicators.getByRole("button", { name: "Review: Follow up" }));
  fireEvent.click(indicators.getByRole("button", { name: "Friction: 1 of 2 processed" }));
  if (mode === "cockpit") {
    expect(onOpenIndicator?.mock.calls).toEqual([["review"], ["friction"]]);
    expect(onOpenArtifact).not.toHaveBeenCalled();
  } else {
    expect(onOpenArtifact.mock.calls).toEqual([
      [card.task, "review.md"],
      [card.task, "friction.md"],
    ]);
  }
});

it.each([
  ["yes", "Reviewed"],
  ["notNeeded", "Review: Not needed"],
  ["unknown", "Review: Unknown"],
  ["no", "Not reviewed"],
] as const)("shows the %s review state without a file action", async (reviewed, label) => {
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === "read_task_sessions"
      ? {
          rows: [],
          reviewed,
          extraFixes: false,
        }
      : null,
  );
  try {
    renderDetails({ card: cardFor({ statusText: "✅ Done" }) });
    const indicators = within(await screen.findByRole("region", { name: "Indicators" }));
    expect(indicators.getByText(label)).toBeVisible();
    expect(indicators.queryByRole("button")).toBeNull();
  } finally {
    vi.mocked(invoke).mockImplementation(async () => null);
  }
});

it("does not offer Review when the task has no readable review", () => {
  renderDetails({ card: cardFor({ hasReview: false }) });
  expect(within(section("Task files")).queryByRole("button", { name: "Review" })).toBeNull();
});

it.each([
  [null, "No recorded assignment."],
  [
    { owner: "fixture-owner", started: "2026-09-07T00:00:00Z" },
    "Assigned to fixture-owner since 2026-09-07T00:00:00Z.",
  ],
] as const)("Task files assignment wording: %s", (lock, wording) => {
  renderDetails({ card: cardFor({ lock }) });
  expect(within(section("Task files")).getByText(wording)).toBeVisible();
});

it("keeps the unfinished section order and field groups", () => {
  const goal = "Read the complete task goal with normal spacing. ".repeat(8) + "x".repeat(300);
  const card = cardFor({
    goalText: `Operator request:  ${goal.slice(0, 220)}…`,
    briefSources: {
      goalText: `Operator request:  ${goal}`,
      notesText: null,
      planGoalText: null,
      planSummaryText: null,
    },
    progressPercent: 75,
    statusText: "🟡 In progress",
    kanban: makeKanbanMetadata({
      handoffNextAction: "Review close evidence.",
      handoffEvidence: "Checked changes; Report saved",
    }),
  });
  const { container } = renderDetails({ card });
  expect(
    Array.from(
      container.firstElementChild!.children,
      (element) =>
        element.querySelector("h3, summary")?.textContent ?? element.getAttribute("aria-label"),
    ),
  ).toEqual([
    "Task brief",
    "PR/CI",
    "General info",
    "Task resources",
    "Workspace and branch context",
    "Task files",
    "Evidence",
    "Raw transitions and warnings",
  ]);
  expect(field("Task brief")).toHaveClass("kanban-detail-field", "kanban-detail-value");
  expect(field("Task brief").querySelector("dd")).toHaveTextContent(goal);
  const summary = section("Task brief").querySelector("dl.kanban-detail-summary-classified")!;
  expect(summary.parentElement).toHaveClass("kanban-detail-box-scroller");
  expect(summary.parentElement?.previousElementSibling).toBe(field("Task brief"));
  expect(Array.from(summary.querySelectorAll("dt"), (title) => title.textContent)).toEqual([
    "Status",
    "Progress",
    "Lane",
    "Type",
    "Area",
  ]);
  expect(screen.getByRole("region", { name: "Task sessions" }).parentElement).toBe(
    section("Task brief"),
  );

  const general = section("General info");
  const box = general.querySelector("dl.kanban-detail-compact-group")!;
  const metadata = general.querySelector("dl.kanban-detail-metadata-grid")!;
  expect(box.parentElement).toBe(metadata.nextElementSibling);
  expect(box.parentElement).toHaveClass("kanban-detail-box-scroller");
  expect(box.children).toHaveLength(4);
  expect(field("Last outcome").parentElement).toBe(metadata);
  expect(field("AI session").parentElement).toBe(metadata);
  expect(field("AI session")).toHaveClass("kanban-detail-field-wide");
  expect(field("Last outcome")).toHaveClass("kanban-detail-field-wide");
  expect(field("Run ID")).toHaveClass("kanban-detail-field-noisy");
  const nextAction = general.firstElementChild!.nextElementSibling!;
  expect(nextAction).toBe(field("Next action"));
  expect(nextAction).toHaveClass("kanban-detail-field", "kanban-detail-value");
  expect(nextAction).not.toHaveClass("warning");
  expect(nextAction.querySelector("dd")).toHaveTextContent("Review close evidence.");
  expect(nextAction.nextElementSibling).toBe(metadata);
  expect(screen.getByRole("button", { name: "Refresh workspace Git context" })).toBeVisible();
  const evidence = screen.getByRole("list", { name: "Evidence items" });
  expect(evidence).toHaveClass("kanban-detail-field");
  expect(evidence.closest("section")).toBe(section("Evidence"));
  expect(screen.getAllByRole("list", { name: "Evidence items" })).toHaveLength(1);
  expect(evidence.querySelector("dt")).toBeNull();
  expect(within(evidence).getAllByRole("listitem")).toHaveLength(2);
});

it("orders the finished result and keeps obligations outside technical details", async () => {
  vi.mocked(invoke).mockImplementation(async (command) =>
    command === "read_task_sessions"
      ? {
          rows: [],
          reviewed: "no",
          extraFixes: false,
          handoff: "## Task handoff <!-- pivan-task-handoff: done -->\n\n**Worker result.**",
        }
      : null,
  );
  try {
    const card = cardFor({
      statusText: "✅ Done",
      goalText: "Fixture brief.",
      reviewVerdict: "keep",
      kanbanReadWarnings: ["A metadata field could not be read."],
      kanban: makeKanbanMetadata({
        handoffNextAction: "Follow up on the pending check.",
        warnings: ["Cleanup failed; the worktree remains."],
        guardrails: [makeKanbanGuardrail({ label: "Deployment approval" })],
        scheduler: makeKanbanScheduler({ lastOutcome: "Last run settled." }),
      }),
    });
    const { container } = renderDetails({ card, dispatcherError: "Resume failed." });
    await screen.findByRole("region", { name: "Result" });
    expect(
      Array.from(
        container.firstElementChild!.children,
        (element) =>
          element.querySelector("h3, summary")?.textContent ?? element.getAttribute("aria-label"),
      ),
    ).toEqual([
      "Task brief",
      "Result",
      "Indicators",
      "Task sessions",
      "PR/CI",
      "General info",
      "Technical details",
    ]);
    const summary = screen.getByText("Technical details");
    const technical = summary.closest("details")!;
    expect(technical.open).toBe(false);
    expect(within(technical).getByText("Last run settled.", { selector: "dd" })).not.toBeVisible();
    for (const text of [
      "Follow up on the pending check.",
      "A metadata field could not be read.",
      "Cleanup failed; the worktree remains.",
      "Resume failed.",
    ]) {
      expect(screen.getByText(text)).toBeVisible();
      expect(technical).not.toContainElement(screen.getByText(text));
    }
    expect(screen.getByRole("list", { name: "Engineering observations" })).toBeVisible();
    fireEvent.click(summary);
    expect(technical.open).toBe(true);
    expect(within(technical).getByRole("heading", { name: "Task resources" })).toBeVisible();
  } finally {
    vi.mocked(invoke).mockImplementation(async () => null);
  }
});

it("keeps inventory errors with their controls and a real Cancelled blocker outside", async () => {
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "list_all_git_changes") throw new Error("Git scan denied.");
    if (command === "source_browser") throw new Error("Source catalog denied.");
    return null;
  });
  try {
    const card = cardFor({
      statusText: "❌ Cancelled",
      kanban: makeKanbanMetadata({
        currentLane: "Cancelled",
        autonomyLevel: "A0",
        repositories: [{ ...repository, pullRequests: [] }],
      }),
    });
    const { store } = renderDetails({ card });
    act(() => {
      store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([card.task])));
    });
    const summary = screen.getByText("Technical details");
    const general = within(section("General info"));
    expect(general.getByRole("list", { name: "Current blockers and gates" })).toHaveTextContent(
      "Autonomy level must be A1 or higher.",
    );
    expect(
      general.queryByText(/not dispatchable|Git scan denied|Source catalog denied/),
    ).toBeNull();
    expect(await screen.findByText(/Git scan denied/)).not.toBeVisible();
    fireEvent.click(summary);
    const branch = within(screen.getByRole("region", { name: "Workspace and branch context" }));
    expect(branch.getByRole("button", { name: "Refresh workspace Git context" })).toBeVisible();
    expect(branch.getByRole("status")).toHaveTextContent("Git scan denied.");
    const resources = within(screen.getByRole("region", { name: "Task resources" }));
    const reveal = resources.getByRole("button", { name: /^Reveal repohub-gui · Primary clone/ });
    expect(reveal).toBeDisabled();
    await waitFor(() =>
      expect(reveal).toHaveAccessibleDescription(expect.stringContaining("Source catalog denied.")),
    );
  } finally {
    vi.mocked(invoke).mockImplementation(async () => null);
  }
});

it("measures bounded width preference again after values change", () => {
  const measureText = vi.fn((text: string) => ({ width: text.length * 10 }));
  const context = { font: "", measureText } as unknown as CanvasRenderingContext2D;
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
  const props = { onOpenArtifact: vi.fn() };
  try {
    const metadata = makeKanbanMetadata({
      classification: { workType: "Long type ".repeat(90), area: "Task details" },
      createdWithPivanVersion: "0.5.3",
    });
    const { rerender } = renderDetails({ ...props, card: cardFor({ kanban: metadata }) });
    const growth = (label: string) =>
      Number(field(label).style.getPropertyValue("--detail-value-grow"));
    expect(growth("Type")).toBeGreaterThan(growth("Created with Pivan"));
    expect(growth("Type")).toBeLessThanOrEqual(320);
    expect(field("Type")).toHaveTextContent(metadata.classification!.workType.trim());
    rerender(
      <KanbanTaskDetailContent
        {...props}
        card={cardFor({
          kanban: makeKanbanMetadata({ classification: { workType: "Fix", area: "Kanban" } }),
        })}
      />,
    );
    expect(growth("Type")).toBe(1);
    expect(measureText).toHaveBeenCalled();
  } finally {
    getContext.mockRestore();
  }
});

it("makes only the overflowing summary group focusable, and drops focusability after resize", () => {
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
  const scrollWidth = vi
    .spyOn(HTMLElement.prototype, "scrollWidth", "get")
    .mockImplementation(function (this: HTMLElement) {
      return this.querySelector(".kanban-detail-summary-group") ? width : 300;
    });
  let width = 300;
  try {
    renderDetails({ card: cardFor({ kanban: null }) });
    expect(section("Task brief").querySelectorAll(".kanban-detail-summary-group dt")).toHaveLength(
      3,
    );
    expect(screen.queryByRole("group", { name: "Task summary fields" })).toBeNull();
    width = 580;
    act(() => observers.forEach((notify) => notify()));
    const summary = screen.getByRole("group", { name: "Task summary fields" });
    expect(summary).toHaveAttribute("tabindex", "0");
    summary.focus();
    expect(summary).toHaveFocus();
    expect(screen.queryByRole("group", { name: "Run and version fields" })).toBeNull();
    width = 300;
    act(() => observers.forEach((notify) => notify()));
    expect(screen.queryByRole("group", { name: "Task summary fields" })).toBeNull();
    expect(summary).not.toHaveAttribute("tabindex");
  } finally {
    clientWidth.mockRestore();
    scrollWidth.mockRestore();
    vi.unstubAllGlobals();
  }
});

it("expands change size on the PR that recorded it, not its older sibling", () => {
  const counts = {
    files: 3,
    linesAdded: 1200,
    linesRemoved: 40,
    charsAdded: 12000,
    charsRemoved: 400,
  };
  const lockfile = {
    files: 1,
    linesAdded: 2000,
    linesRemoved: 0,
    charsAdded: 20000,
    charsRemoved: 0,
  };
  const changeSize: KanbanChangeSize = {
    measuredAt: "2026-12-10T12:00:00Z",
    schemaVersion: 1,
    baseCommit: "a".repeat(40),
    mergeCommit: "b".repeat(40),
    rulesSource: "default",
    rulesVersion: "1",
    fallback: { used: true, reason: "rules script: timed out" },
    truncated: false,
    renameCount: 1,
    binaryFiles: 0,
    totals: { headline: counts, all: { ...counts, files: 4, linesAdded: 3200, charsAdded: 32000 } },
    categories: [
      {
        ...counts,
        id: "production",
        label: "Production code",
        headline: true,
        languages: [
          {
            files: 2,
            linesAdded: 1190,
            linesRemoved: 40,
            charsAdded: 11900,
            charsRemoved: 400,
            language: "Rust",
          },
          {
            files: 1,
            linesAdded: 10,
            linesRemoved: 0,
            charsAdded: 100,
            charsRemoved: 0,
            language: "TypeScript",
          },
        ],
      },
      {
        ...lockfile,
        id: "generated",
        label: "Lockfiles / generated",
        headline: false,
        languages: [],
      },
    ],
  };
  const kanban = makeKanbanMetadata({
    repositories: [
      {
        ...repository,
        pullRequests: [
          { ...pr, changeSize },
          { ...pr, number: 8 },
        ],
      },
    ],
  });
  const { rerender } = renderDetails({ card: cardFor({ kanban }) });
  const evidence = within(screen.getByRole("list", { name: "Repository PR and CI evidence" }));
  const [recorded, older] = evidence.getAllByRole("listitem");
  const summary = within(recorded).getByText(/^Change size ·/);
  const disclosure = summary.closest("details")!;
  expect(disclosure.open).toBe(true);
  expect(older.querySelector("details")).toBeNull();
  fireEvent.click(summary);
  expect(disclosure.open).toBe(false);
  rerender(
    <KanbanTaskDetailContent card={cardFor({ kanban: { ...kanban } })} onOpenArtifact={vi.fn()} />,
  );
  expect(disclosure.open).toBe(false);
  fireEvent.click(summary);
  expect(disclosure.open).toBe(true);
  const body = within(disclosure);
  expect(body.getByRole("img", { name: /^Change size for .* #7, chars/ })).toBeVisible();
  const category = body.getByRole("button", { name: /^Production code/ });
  expect(category).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(category);
  fireEvent.click(body.getByRole("button", { name: "Table" }));
  const table = body.getByRole("table");
  expect(within(table).getByRole("rowheader", { name: "Rust" })).toBeVisible();
  const total = within(table).getByRole("row", { name: /^Total/ });
  expect(within(total).getByRole("cell", { name: "+12.0k / −400" })).toBeVisible();
  expect(within(table).getByText("Not in total")).toBeVisible();
});

it.each([0, 1, 2])("renders one box per recorded branch (%i)", (count) => {
  const repositories = Array.from({ length: count }, (_, index) => ({
    ...repository,
    name: `repository-${index}-${"long".repeat(30)}`,
    featureBranch: `feature/${index}-${"branch".repeat(50)}`,
    pullRequests: index === 0 ? [] : [pr],
  }));
  renderDetails({ card: cardFor({ kanban: makeKanbanMetadata({ repositories }) }) });
  const list = screen.queryByRole("list", { name: "Repository branch context" });
  if (!count) {
    expect(list).toBeNull();
    return;
  }
  const rows = within(list!).getAllByRole("listitem");
  expect(rows).toHaveLength(count);
  rows.forEach((row, index) => {
    expect(row).toHaveClass("kanban-detail-field");
    expect(row).toHaveTextContent(repositories[index].name);
    expect(row).toHaveTextContent(repositories[index].featureBranch);
    expect(row).toHaveTextContent(`base main · ${index ? "1 PR" : "no PR"}`);
    expect(within(row).queryByRole("link")).toBeNull();
  });
});

it("starts populated raw history closed and preserves both explicit choices across same-task updates", () => {
  const history = makeKanbanMetadata({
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
  const props = { onOpenArtifact: vi.fn(), card: cardFor({ kanban: history }) };
  const { rerender } = renderDetails(props);
  const summary = screen.getByText("Raw transitions and warnings");
  const disclosure = summary.closest("details")!;
  const warning = within(disclosure).getByText("Recorded branch differs from scan.");
  const update = (handoffNextAction: string) =>
    rerender(
      <KanbanTaskDetailContent
        {...props}
        card={cardFor({ kanban: { ...history, handoffNextAction } })}
      />,
    );
  const rows = () =>
    within(disclosure)
      .getAllByRole("listitem")
      .map((row) => row.textContent);
  const expected = [
    "2026-10-12T14:00:00Z — Implementation → Validation — Ready for smoke.",
    "2026-10-12T14:01:00Z — qa — Focused checks passed.",
    "Recorded branch differs from scan.",
    "Local evidence retained.",
  ];
  expect(summary).toBeVisible();
  expect(disclosure.open).toBe(false);
  expect(warning).not.toBeVisible();
  fireEvent.click(summary);
  expect(rows()).toEqual(expected);
  update("Updated while expanded.");
  expect(summary.closest("details")).toBe(disclosure);
  expect(warning).toBeVisible();
  expect(rows()).toEqual(expected);
  fireEvent.click(summary);
  update("Updated while closed.");
  expect(disclosure.open).toBe(false);
  expect(warning).not.toBeVisible();
  fireEvent.click(summary);
  expect(rows()).toEqual(expected);
});

it.each([null, makeKanbanMetadata()])("discloses the empty raw-history fallback", (kanban) => {
  renderDetails({ card: cardFor({ kanban }) });
  const summary = screen.getByText("Raw transitions and warnings");
  const disclosure = summary.closest("details")!;
  const fallback = disclosure.querySelector("p")!;
  expect(disclosure.open).toBe(false);
  expect(fallback).not.toBeVisible();
  fireEvent.click(summary);
  expect(disclosure.open).toBe(true);
  expect(fallback).toBeVisible();
  expect(disclosure.querySelector(".warning")).toBeNull();
});

it.each(["🟡 Not started", "✅ Done", "🔴 Blocked", "🔵 Research", "🔵 Proposed"])(
  "does not offer Review or Start in Details for %s",
  (statusText) => {
    const card = cardFor({
      statusText,
      kanban:
        statusText === "🟡 Not started"
          ? null
          : makeKanbanMetadata({ warnings: ["Unsupported schema3"] }),
    });
    renderDetails({ card });
    expect(screen.queryByRole("button", { name: "Review proposal" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Resume task run" })).toBeNull();
    expect(section("General info").querySelector(".kanban-detail-actions")).toBeNull();
  },
);

it("offers Resume only when available, passes the task and shows submission errors", async () => {
  const kanban = makeKanbanMetadata({
    scheduler: makeKanbanScheduler({
      piSession: "recorded-session cockpit:9",
      piSessionPath: path,
    }),
  });
  const card = cardFor({ kanban });
  const onResumeDispatcher = vi.fn();
  const props = { card, onOpenArtifact: vi.fn(), onResumeDispatcher };
  const { rerender } = renderDetails(props);
  const resume = () => screen.queryByRole("button", { name: "Resume task run" });
  expect(resume()).toBeNull();
  rerender(<KanbanTaskDetailContent {...props} localResumeSessionPath={path} />);
  fireEvent.click(resume()!);
  expect(onResumeDispatcher).toHaveBeenCalledExactlyOnceWith(card.task);
  rerender(<KanbanTaskDetailContent {...props} localResumeSessionPath={path} dispatcherSaving />);
  expect(resume()).toBeNull();
  rerender(
    <KanbanTaskDetailContent
      {...props}
      localResumeSessionPath={path}
      dispatcherError="Resume failed: session unavailable."
    />,
  );
  expect(resume()).toBeEnabled();
  expect(screen.getByText("Resume failed: session unavailable.")).toHaveClass("kanban-error-text");
  await act(async () => {});
});

it.each([
  {
    name: "historical proposal notice",
    statusText: "🔵 Proposed",
    wording:
      "Historical proposed ticket: it cannot be started. New work uses ordinary task creation.",
  },
  {
    name: "actionable blocker",
    kanban: makeKanbanMetadata({ autonomyLevel: "A0" }),
    wording: "Autonomy level must be A1 or higher.",
    group: "Current blockers and gates",
  },
  {
    name: "engineering observation, not a blocker",
    kanban: makeKanbanMetadata({
      currentLane: "Done",
      guardrails: [makeKanbanGuardrail({ label: "Tests", checked: false, status: "failed" })],
    }),
    statusText: "✅ Done",
    wording: "Tests: failed",
    group: "Engineering observations",
  },
  {
    name: "muted empty evidence",
    kanban: null,
    wording: "No explicit evidence recorded yet.",
    group: "Evidence items",
  },
])("Details wording: $name", ({ wording, group, ...task }) => {
  renderDetails({ card: cardFor(task) });
  const scope = group ? within(screen.getByLabelText(group)) : screen;
  const text = scope.getByText(wording);
  expect(text).toBeVisible();
  if (group === "Current blockers and gates") {
    expect(screen.getByLabelText(group)).toHaveClass("warning");
    expect(section("General info").querySelector(".kanban-detail-value")).not.toHaveClass(
      "warning",
    );
  }
  if (group === "Engineering observations") {
    expect(screen.queryByLabelText("Current blockers and gates")).toBeNull();
  }
  if (group === "Evidence items") expect(text).toHaveClass("kanban-branch-muted");
  if (group?.includes("friction")) expect(text).toHaveClass("kanban-badge", "neutral");
});

it("never invokes successor capabilities as the workspace refreshes or the selected task changes", async () => {
  vi.useFakeTimers();
  vi.mocked(invoke).mockClear();
  const task = makeTaskSummary({
    kanban: makeKanbanMetadata({ successor: "epics/E0001-test/T0002-next" }),
  });
  const candidate = makeTaskSummary({
    id: "T0002",
    path: "/ws/epics/E0001-test/T0002-next",
    statusText: "✅ Done",
  });
  const summary = makePivanWorkspaceWithTasks([task, candidate], { root: "/ws" });
  const [first, second] = deriveKanbanCards(summary.epics);
  const props = { onOpenArtifact: vi.fn() };
  const { rerender, store, unmount } = renderDetails({ ...props, card: first });
  const assertNoSuccessor = () => {
    expect(screen.queryByRole("region", { name: "Automatic successor" })).toBeNull();
    expect(screen.queryByLabelText("Successor task")).toBeNull();
    expect(
      screen.queryByRole("button", { name: /Authorize successor|Revoke successor/ }),
    ).toBeNull();
    expect(
      vi.mocked(invoke).mock.calls.filter(([name]) => /^(task_successor|task_chain)/.test(name)),
    ).toEqual([]);
  };
  try {
    assertNoSuccessor();
    for (const tasks of [[task], [task, candidate], [candidate], []]) {
      act(() =>
        store.dispatch(summaryRefreshed(makePivanWorkspaceWithTasks(tasks, { root: "/ws" }))),
      );
      await act(() => vi.advanceTimersByTimeAsync(1000));
      assertNoSuccessor();
    }
    rerender(<KanbanTaskDetailContent {...props} card={second} />);
    act(() =>
      store.dispatch(summaryRefreshed(makePivanWorkspaceWithTasks([], { root: "/other" }))),
    );
    await act(() => vi.advanceTimersByTimeAsync(1000));
    assertNoSuccessor();
    fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
    expect(props.onOpenArtifact).toHaveBeenCalledWith(candidate, "checklist.md");
  } finally {
    unmount();
    vi.useRealTimers();
  }
});
