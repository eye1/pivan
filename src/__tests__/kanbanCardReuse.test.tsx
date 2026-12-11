import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import {
  deriveKanbanCard,
  deriveKanbanCards,
  deriveTaskBriefSelection,
  type KanbanCard,
} from "../features/kanban/model/kanbanBoard";
import { selectKanbanCards } from "../features/kanban/state/kanbanCardSelectors";
import { cleanBriefText } from "../shared/documents/task-brief-text";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { summaryRefreshed, workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { useAppSelector } from "../store/hooks";
import type { EpicSummary, TaskSummary, WorkspaceSummary } from "../types";
import {
  createTestStore,
  makeEpicSummary,
  makeKanbanMetadata,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

const cleaned = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock("../shared/documents/task-brief-text", async (original) => {
  const actual = await original<typeof import("../shared/documents/task-brief-text")>();
  return {
    ...actual,
    cleanBriefText: vi.fn((text: string) => {
      cleaned.texts.push(text);
      return actual.cleanBriefText(text);
    }),
  };
});
const workspaceMocks = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({ readWorkspaceFile: async () => "" });
});
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("../services/workspace", () => ({
  ...workspaceMocks.mocks,
  listTaskScreenshots: vi.fn(async () => []),
  readTaskScreenshot: vi.fn(async () => ""),
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

beforeEach(() => {
  workspaceMocks.reset();
  cleaned.texts = [];
});

const ROOT = "/large";

function linkedTask(epicId: string, index: number): TaskSummary {
  const id = `T${String(index).padStart(4, "0")}`;
  const goal = `Task ${id} keeps its own outcome. See [the spec](../${id}/tech-spec.md) for details.`;
  return makeTaskSummary({
    id,
    slug: `task-${index}`,
    path: `${ROOT}/epics/${epicId}/${id}-task-${index}`,
    statusText: index % 3 === 0 ? "✅ Done" : "🟡 In progress",
    goalText: goal,
    notesText: `Notes for ${id} mention [issue](https://example.com/${index}).`,
    planSummaryText: `Approach for ${id} follows [the plan](plan.md).`,
    briefSources: {
      goalText: `${goal} Longer [context](../${id}/plan.md).`,
      notesText: null,
      planGoalText: null,
      planSummaryText: null,
    },
    kanban: makeKanbanMetadata({ currentLane: index % 3 === 0 ? "Done" : "Coding" }),
  });
}

function largeWorkspace(taskCount: number, root = ROOT): WorkspaceSummary {
  const epics: EpicSummary[] = [0, 1, 2, 3].map((epicIndex) => {
    const id = `E000${epicIndex + 1}`;
    return makeEpicSummary({
      id,
      slug: `epic-${epicIndex}`,
      path: `${root}/epics/${id}`,
      tasks: Array.from({ length: taskCount / 4 }, (_, i) => {
        const task = linkedTask(id, epicIndex * 1000 + i + 1);
        return { ...task, path: task.path.replace(ROOT, root) };
      }),
    });
  });
  return { root, epics, repos: [] };
}

function valueEqualRefresh(summary: WorkspaceSummary): WorkspaceSummary {
  return structuredClone(summary);
}

function cleanedTasks() {
  return new Set(cleaned.texts.map((text) => /T\d{4}/.exec(text)?.[0]));
}

function renderCockpit(summary: WorkspaceSummary, taskPath: string) {
  const defaults = createTestStore().getState();
  const store = createTestStore({ harness: { ...defaults.harness, liveCockpitSessionId: 1 } });
  store.dispatch(workspaceLoaded(summary));
  store.dispatch(taskRemembered({ sessionId: 1, taskPath }));
  return renderWithProviders(<TaskCockpitPane />, { store });
}

describe("Cockpit derives only the linked task's card", () => {
  it.each([240, 960])("cleans only the selected task's briefs with %i tasks", (count) => {
    const summary = largeWorkspace(count, `/single-${count}`);
    const first = summary.epics[0]!.tasks[1]!;
    const second = summary.epics[3]!.tasks[5]!;
    const { store } = renderCockpit(summary, first.path);
    expect(screen.getByText(`${first.id} — ${first.slug}`)).toBeTruthy();
    expect(cleanedTasks()).toEqual(new Set([first.id]));
    cleaned.texts = [];

    act(() => store.dispatch(taskRemembered({ sessionId: 1, taskPath: second.path })));

    expect(screen.getByText(`${second.id} — ${second.slug}`)).toBeTruthy();
    expect(cleaned.texts.length).toBeGreaterThan(0);
    expect(cleaned.texts.length).toBeLessThanOrEqual(8);
    expect(cleanedTasks()).toEqual(new Set([second.id]));
  });

  it("gives the same card as the board for proposals, stale Done lanes and other epics", () => {
    const proposal = makeTaskSummary({
      id: "T0901",
      path: `${ROOT}/epics/E0009/T0901-proposal`,
      statusText: "🔵 Proposed",
      taskCreationState: "creating",
    });
    const staleDone = makeTaskSummary({
      id: "T0902",
      path: `${ROOT}/epics/E0009/T0902-stale`,
      statusText: "✅ Done",
      kanban: makeKanbanMetadata({ currentLane: "Coding" }),
    });
    const hidden = makeTaskSummary({
      id: "T0903",
      path: `${ROOT}/epics/E0009/T0903-hidden`,
      taskCreationState: "creating",
    });
    const extra = makeEpicSummary({
      id: "E0009",
      path: `${ROOT}/epics/E0009`,
      tasks: [proposal, staleDone, hidden],
    });
    const summary = largeWorkspace(8);
    summary.epics.push(extra);
    const board = deriveKanbanCards(summary.epics);
    for (const task of [proposal, staleDone, summary.epics[2]!.tasks[1]!]) {
      const epic = summary.epics.find((candidate) => candidate.tasks.includes(task))!;
      expect(deriveKanbanCard(epic, task)).toEqual(board.find((card) => card.task === task));
    }
    expect(deriveKanbanCard(extra, hidden)).toBeNull();
  });
});

function Board() {
  const workspace = useAppSelector((state) => state.workspace.summary);
  return (
    <KanbanBoardPane
      workspace={workspace}
      selectedTaskPath={null}
      onOpenTask={vi.fn()}
      onOpenArtifact={vi.fn()}
    />
  );
}

function BoardAndCockpit({ showBoard }: { showBoard: boolean }) {
  return showBoard ? <Board /> : <TaskCockpitPane />;
}

describe("Board reuses cards and briefs", () => {
  it("reuses cards across hide/show and briefs across value-equal full refreshes", () => {
    const summary = largeWorkspace(240, "/reuse");
    const target = summary.epics[1]!.tasks[2]!;
    const { store, rerender } = renderCockpit(summary, target.path);
    rerender(<BoardAndCockpit showBoard />);
    expect(screen.getAllByText(/keeps its own outcome/).length).toBeGreaterThan(0);

    cleaned.texts = [];
    rerender(<BoardAndCockpit showBoard={false} />);
    rerender(<BoardAndCockpit showBoard />);
    expect(cleaned.texts).toEqual([]);

    act(() => store.dispatch(summaryRefreshed(valueEqualRefresh(summary))));
    rerender(<BoardAndCockpit showBoard={false} />);
    rerender(<BoardAndCockpit showBoard />);
    expect(cleaned.texts).toEqual([]);

    const edited = valueEqualRefresh(summary);
    const editedTask = edited.epics[1]!.tasks[2]!;
    editedTask.goalText = "Operators now see the edited goal on the card and in Cockpit.";
    editedTask.briefSources = { ...editedTask.briefSources!, goalText: editedTask.goalText };
    act(() => store.dispatch(summaryRefreshed(edited)));
    expect(cleanedTasks()).toEqual(new Set([undefined]));
    expect(screen.getByText(editedTask.goalText)).toBeTruthy();

    rerender(<BoardAndCockpit showBoard={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Task brief" }));
    expect(screen.getByRole("dialog", { name: "Task brief" }).textContent).toBe(
      editedTask.goalText,
    );
  });

  it("keeps the shared selector stable for the same summary and drops removed tasks", () => {
    const summary = largeWorkspace(8, "/prune");
    const cards = selectKanbanCards(summary);
    expect(selectKanbanCards(summary)).toBe(cards);

    const removed = summary.epics[0]!.tasks[0]!;
    const smaller = valueEqualRefresh(summary);
    smaller.epics[0]!.tasks.shift();
    selectKanbanCards(smaller);
    cleaned.texts = [];
    selectKanbanCards(valueEqualRefresh(summary));
    expect(cleanedTasks()).toEqual(new Set([removed.id]));
  });

  it("does not reuse briefs across workspace roots with the same relative tasks", () => {
    const first = largeWorkspace(4, "/one");
    const second = largeWorkspace(4, "/two");
    second.epics[0]!.tasks[0]!.goalText = "The second workspace has its own distinct brief.";
    selectKanbanCards(first);
    expect(selectKanbanCards(second)[0]!.summary).toBe(
      "The second workspace has its own distinct brief.",
    );
  });
});

describe("Brief freshness", () => {
  it.each([
    ["Goal", { goalText: "A brand new goal for the operator." }],
    ["Notes", { goalText: null, notesText: "Fresh notes become the brief now." }],
    ["slug", { goalText: null, notesText: null, planSummaryText: null, slug: "renamed-task" }],
  ] satisfies [string, Partial<TaskSummary>][])(
    "recomputes after a %s change",
    (_label, change) => {
      const task = linkedTask("E0001", 77);
      const before = deriveTaskBriefSelection(task, task.kanban ?? null);
      const after = { ...task, ...change, briefSources: undefined };
      expect(deriveTaskBriefSelection(after, task.kanban ?? null)).toEqual(
        eagerBriefSelection(after, task.kanban ?? null),
      );
      expect(deriveTaskBriefSelection(after, task.kanban ?? null)).not.toEqual(before);
    },
  );

  it("uses a changed Kanban next action when no document text is useful", () => {
    const task = makeTaskSummary({ goalText: null, notesText: null, path: "/ws/next" });
    const first = makeKanbanMetadata({ handoffNextAction: "Wait for the first reviewer." });
    const second = makeKanbanMetadata({ handoffNextAction: "Merge after the second review." });
    expect(deriveTaskBriefSelection(task, first).text).toBe("Wait for the first reviewer.");
    expect(deriveTaskBriefSelection(task, second).text).toBe("Merge after the second review.");
  });
});

const GENERIC = new Set([
  "activate the task when ready to execute",
  "define plan and checklist",
  "complete planning and entry criteria",
  "record findings and implementation approach",
  "continue implementation on the task branch",
  "run guardrails and capture smoke evidence",
  "open/update pr and process review",
  "deliver the output to its agreed destination",
  "confirm merge/build/deploy approvals",
  "closed or cancelled",
]);
function normalize(value: string) {
  return value
    .trim()
    .replace(/^created from operator request:\s*/i, "")
    .replace(/^operator request:\s*/i, "")
    .replace(/\s+/g, " ")
    .replace(/[.。]+$/, "")
    .toLowerCase();
}
function tidy(value: string, max = 165) {
  const text = value
    .trim()
    .replace(/^created from operator request:\s*/i, "")
    .replace(/^operator request:\s*/i, "")
    .replace(/\s+/g, " ");
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`;
}
function lowSignal(value: string | null | undefined) {
  if (!value) return true;
  const text = normalize(value);
  return (
    text.length < 12 ||
    GENERIC.has(text) ||
    /^phase \d+\b/.test(text) ||
    /^define (the )?plan/.test(text) ||
    /^write (the )?plan/.test(text)
  );
}
function eagerCardSummary(
  task: TaskSummary,
  metadata: TaskSummary["kanban"],
): { text: string; fullText?: string; source: string } {
  const candidates = [
    { text: task.goalText, fullText: task.briefSources?.goalText, source: "checklist Goal" },
    { text: task.notesText, fullText: task.briefSources?.notesText, source: "checklist Notes" },
    { text: task.planGoalText, fullText: task.briefSources?.planGoalText, source: "plan Goal" },
    {
      text: task.planSummaryText,
      fullText: task.briefSources?.planSummaryText,
      source: "plan Approach",
    },
    { text: metadata?.handoffNextAction, source: "Kanban next action" },
  ].map((candidate) => ({
    ...candidate,
    text: candidate.text == null ? candidate.text : cleanBriefText(candidate.text),
    fullText: candidate.fullText == null ? candidate.fullText : cleanBriefText(candidate.fullText),
  }));
  for (const candidate of candidates) {
    if (lowSignal(candidate.text)) continue;
    return {
      text: tidy(candidate.text ?? ""),
      fullText: candidate.fullText || candidate.text || "",
      source: candidate.source,
    };
  }
  const slugText = task.slug
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
  return { text: slugText, source: "task slug" };
}
function eagerBriefSelection(task: TaskSummary, metadata: TaskSummary["kanban"]) {
  const selected = eagerCardSummary(task, metadata ?? null);
  return {
    text: tidy(selected.fullText ?? selected.text, Infinity),
    source: selected.source,
  };
}

describe("Lazy cleaning matches the eager selection", () => {
  const link = "See [the spec](tech-spec.md).";
  const variants: Partial<TaskSummary>[] = [
    { goalText: `Operators see the fixed chart. ${link}` },
    { goalText: link },
    { goalText: "Define plan and checklist.", notesText: "Notes carry [the reason](../a.md)." },
    {
      goalText: "Phase 1",
      notesText: "Short.",
      planGoalText: "Plan goal with an [external](https://example.com) link.",
    },
    { goalText: null, notesText: null, planSummaryText: `Approach text is long enough. ${link}` },
    { goalText: null, notesText: null, planSummaryText: null },
    { goalText: "x".repeat(400) },
    {
      goalText: "Created from operator request: keep the board readable.",
      briefSources: {
        goalText: "",
        notesText: null,
        planGoalText: null,
        planSummaryText: null,
      },
    },
    {
      goalText: "Board goal sentence long enough.",
      briefSources: {
        goalText: `Board goal sentence long enough. ${link} More context.`,
        notesText: null,
        planGoalText: null,
        planSummaryText: null,
      },
    },
    { statusText: "🔵 Proposed", taskCreationState: "creating" },
    { statusText: "✅ Done", kanban: makeKanbanMetadata({ currentLane: "QA" }) },
    {
      goalText: null,
      kanban: makeKanbanMetadata({ handoffNextAction: "Continue implementation on the task." }),
    },
  ];

  it("stops cleaning at the first useful candidate", () => {
    const task = linkedTask("E0001", 501);
    deriveTaskBriefSelection({ ...task, path: "/lazy/T0501" }, null);
    expect(cleaned.texts).toEqual([task.goalText, task.briefSources!.goalText]);
  });

  it("gives the same brief and card summary as cleaning every candidate first", () => {
    const tasks = variants.map((overrides, index) =>
      makeTaskSummary({
        id: `T${String(index + 1).padStart(4, "0")}`,
        slug: `variant-${index + 1}`,
        path: `/eq/epics/E0001/T${index + 1}`,
        ...overrides,
      }),
    );
    const epic = makeEpicSummary({ id: "E0001", path: "/eq/epics/E0001", tasks });
    const cards = deriveKanbanCards([epic]);
    expect(cards).toHaveLength(tasks.length);
    cards.forEach((card: KanbanCard) => {
      const expected = eagerCardSummary(card.task, card.metadata);
      expect([card.summary, card.summarySource]).toEqual([expected.text, expected.source]);
      expect(deriveTaskBriefSelection(card.task, card.metadata)).toEqual(
        eagerBriefSelection(card.task, card.metadata),
      );
    });
  });
});
