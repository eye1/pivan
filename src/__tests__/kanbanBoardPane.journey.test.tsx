import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { renderWithProviders } from "./test-utils";
import {
  Board,
  onOpenArtifact,
  onOpenTask,
  openDetails,
  renderBoardWithEditorToolbar,
  renderWorkspace,
  taskCard,
} from "./factories/kanbanBoardPane";
import { workspaceLoaded, summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { useAppSelector } from "../store/hooks";
import { showKanbanStartApprovalOptionsSet } from "../store/slices/uiPrefsSlice";
import { listAllGitChanges } from "../services/git";
import {
  createTestStore,
  makeEpicSummary,
  makeKanbanMetadata,
  makeKanbanScheduler,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import type { GitRepoStatus } from "../shared/git";
import { piRpcResolveSessionPath } from "../services/piRpc";
import { resetChoiceMocks } from "./factories/modelChoices";

vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn(async () => []) }));

vi.mock("../services/workspace", () => ({
  readWorkspaceFile: vi.fn(async (path: string) => `disk:${path}`),
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcGetAvailableModelsSnapshot: vi.fn(async () => ({
    models: [{ provider: "openai", id: "gpt-5", thinkingLevels: ["off", "low", "high"] }],
  })),
  piRpcGetSettingsSnapshot: vi.fn(async () => ({
    settings: { thinkingLevels: ["low", "high"] },
  })),
  piRpcResolveSessionPath: vi.fn(async () => "/Users/test/.pi/agent/sessions/workflow-1.jsonl"),
}));

const onStartDispatcher = vi.fn(async () => {});

beforeEach(() => {
  localStorage.clear();
  resetChoiceMocks();
});

describe("Kanban board wiring", () => {
  it("composes the toolbar filters, shows their outcome, and keeps choices on remount", () => {
    const task = (slug: string, createdBy: string) =>
      makeTaskSummary({ slug, path: `/ws/${slug}`, createdBy });
    const mine = task("my-task", "Board Agent");
    const old = {
      ...task("old-delivery", "Board Agent"),
      statusText: "✅ Done",
      terminalAt: "2000-01-01T00:00:00Z",
    };
    const workspace = makePivanWorkspaceWithTasks([mine, old, task("other-owner", "Other")], {
      extraEpics: [
        makeEpicSummary({
          id: "E0008",
          slug: "other-epic",
          path: "/ws/epics/E0008-other-epic",
          tasks: [task("other-epic-task", "Board Agent")],
        }),
      ],
      workspaceOverrides: { currentUser: { name: "Board Agent", error: null } },
    });
    const view = renderBoardWithEditorToolbar({ workspace, selectedTaskPath: mine.path });
    const toolbar = screen.getByRole("button", { name: "Filters" });
    expect(toolbar).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("my-task")).toBeVisible();
    expect(screen.getByText("other-epic-task")).toBeVisible();
    expect(screen.queryByText("old-delivery")).toBeNull();
    fireEvent.click(toolbar);
    const epics = within(screen.getByRole("group", { name: "Epics" }));
    const lanes = within(screen.getByRole("group", { name: "Lanes" }));
    fireEvent.click(epics.getByRole("button", { name: "Select none" }));
    expect(screen.getByRole("status")).toHaveTextContent("Clear filters to bring cards back.");
    expect(epics.getByLabelText("Epic: E0008 — other-epic")).not.toBeChecked();
    fireEvent.click(epics.getByRole("button", { name: "Select all" }));
    expect(screen.getByText("other-epic-task")).toBeVisible();
    fireEvent.click(epics.getByLabelText("Epic: E0008 — other-epic"));
    expect(screen.queryByText("other-epic-task")).toBeNull();
    fireEvent.click(epics.getByRole("button", { name: "Focus current epic" }));
    fireEvent.click(lanes.getByRole("button", { name: "Select none" }));
    expect(screen.queryAllByRole("region", { name: / lane$/ })).toHaveLength(0);
    fireEvent.click(lanes.getByRole("button", { name: "Select all" }));
    expect(screen.getByRole("region", { name: "Validation lane" })).toBeVisible();
    fireEvent.click(lanes.getByLabelText("Lane: Validation"));
    expect(screen.queryByRole("region", { name: "Validation lane" })).toBeNull();
    expect(screen.getByLabelText("Kanban lanes").style.gridTemplateColumns).toContain("repeat(4");
    fireEvent.click(screen.getByRole("checkbox", { name: "My tasks" }));
    expect(screen.getByText("my-task")).toBeVisible();
    expect(screen.queryByText("other-owner")).toBeNull();
    const age = screen.getByRole("combobox", { name: "Task age" });
    expect(age).toHaveValue("7d");
    fireEvent.change(age, { target: { value: "all" } });
    expect(screen.getByText("old-delivery")).toBeVisible();
    view.unmount();
    renderBoardWithEditorToolbar({ workspace });
    expect(screen.getByRole("button", { name: "Filters" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByLabelText("Lane: Validation")).not.toBeChecked();
    expect(screen.getByLabelText("Epic: E0008 — other-epic")).not.toBeChecked();
    expect(screen.getByLabelText("My tasks")).toBeChecked();
    expect(screen.getByLabelText("Task age")).toHaveValue("all");
    expect(screen.getByText("old-delivery")).toBeVisible();
    expect(screen.queryByText("other-owner")).toBeNull();
  });

  it("ignores legacy status prefs, and reloads a short age choice", () => {
    localStorage.setItem(
      "pivan.kanban-filters",
      JSON.stringify({
        filtersCollapsed: false,
        selectedLaneIds: ["done"],
        selectedStatuses: ["todo"],
        taskAgeFilter: "2d",
      }),
    );
    const workspace = makePivanWorkspaceWithTasks([
      makeTaskSummary({
        slug: "closed",
        statusText: "✅ Done",
        terminalAt: "2099-01-01T00:00:00Z",
      }),
      makeTaskSummary({ slug: "active", path: "/ws/active" }),
    ]);
    const view = renderBoardWithEditorToolbar({ workspace });
    expect(screen.getByText("closed")).toBeVisible();
    expect(screen.queryByText("active")).toBeNull();
    expect(localStorage.getItem("pivan.kanban-filters")).not.toContain("selectedStatuses");
    const age = screen.getByLabelText("Task age");
    expect(age).toHaveValue("2d");
    fireEvent.change(age, { target: { value: "3d" } });
    view.unmount();
    renderBoardWithEditorToolbar({ workspace });
    expect(screen.getByLabelText("Task age")).toHaveValue("3d");
  });

  it("keeps pill-only colours through filtering, refresh, lane moves and board remount", () => {
    const workspace = makePivanWorkspaceWithTasks(
      [
        makeTaskSummary({ id: "T0010", slug: "first", path: "/ws/first" }),
        makeTaskSummary({ id: "T0011", slug: "second", path: "/ws/second" }),
      ],
      {
        extraEpics: [
          makeEpicSummary({
            id: "E0008",
            slug: "other",
            path: "/ws/epics/E0008",
            tasks: [makeTaskSummary({ id: "T0020", slug: "third", path: "/ws/third" })],
          }),
        ],
      },
    );
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const props = { workspace, selectedTaskPath: null, onOpenTask, onOpenArtifact };
    const firstMount = renderBoardWithEditorToolbar(props, store);
    const presentation = (label: string) =>
      screen.getAllByLabelText(label).map((pill) => pill.getAttribute("style"));
    const first = presentation("Epic E0007");
    expect(first[0]).toBeTruthy();
    expect(first[0]).toBe(first[1]);
    expect(presentation("Epic E0008")[0]).not.toBe(first[0]);
    for (const card of screen.getAllByTestId("kanban-card")) {
      expect(card.getAttribute("style")).toBeNull();
      expect(card.querySelector(".kanban-card-main")?.getAttribute("style")).toBeNull();
      expect(card.querySelector(".kanban-card-overlays")?.getAttribute("style")).toBeNull();
      expect(within(card).getByRole("button", { name: "Details" })).toBeEnabled();
    }
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByLabelText("Epic: E0007 — repohub-gui"));
    expect(screen.queryByLabelText("Epic E0007")).toBeNull();
    fireEvent.click(screen.getByLabelText("Epic: E0007 — repohub-gui"));
    expect(presentation("Epic E0007")).toEqual(first);
    firstMount.unmount();

    function LiveBoard() {
      const summary = useAppSelector((state) => state.workspace.summary);
      return <KanbanBoardPane {...props} workspace={summary} />;
    }
    const secondMount = renderWithProviders(<LiveBoard />, { store });
    expect(presentation("Epic E0007")).toEqual(first);
    const refreshed = {
      ...workspace,
      epics: [...workspace.epics].reverse().map((epic) => ({
        ...epic,
        tasks: [...epic.tasks]
          .reverse()
          .map((task) => ({ ...task, kanban: makeKanbanMetadata({ currentLane: "QA" }) })),
      })),
    };
    act(() => {
      store.dispatch(summaryRefreshed(refreshed));
    });
    expect(presentation("Epic E0007")).toEqual(first);
    expect(
      within(screen.getByRole("region", { name: "Validation lane" })).getAllByTestId("kanban-card"),
    ).toHaveLength(3);
    act(() => {
      store.dispatch(summaryRefreshed({ ...workspace, epics: [] }));
    });
    expect(screen.queryByLabelText("Epic E0007")).toBeNull();
    act(() => {
      store.dispatch(summaryRefreshed(workspace));
    });
    expect(presentation("Epic E0007")).toEqual(first);
    fireEvent.click(
      within(screen.getAllByTestId("kanban-card")[0]).getByRole("button", { name: "Details" }),
    );
    expect(screen.getByRole("button", { name: "Close Kanban detail" })).toBeEnabled();
    secondMount.unmount();
  });

  it("loads optional Start dialog model/thinking choices and submits selected overrides", async () => {
    const dispatchableTask = makeTaskSummary({
      id: "T0292",
      slug: "model-thinking-overrides",
      path: "/ws/epics/E0007/T0292-model-thinking-overrides",
      progressPercent: 20,
      kanban: makeKanbanMetadata({
        modeType: "Dispatcher-managed",
        currentLane: "Coding",
        substate: "Ready",
      }),
    });
    const workspace = makePivanWorkspaceWithTasks([
      dispatchableTask,
      makeTaskSummary({ slug: "unfinalized", taskCreationState: "creating" }),
    ]);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const before = store.getState();
    renderWithProviders(<Board workspace={workspace} onStartDispatcher={onStartDispatcher} />, {
      store,
    });
    expect(screen.queryByText("unfinalized")).toBeNull();
    const card = taskCard(dispatchableTask);
    const open = () => {
      fireEvent.click(card.getByRole("button", { name: "Start task" }));
      return screen.getByLabelText("Kanban start task confirmation");
    };
    let dialog = open();
    expect(within(dialog).getByText(`Start ${dispatchableTask.id}`)).toBeVisible();
    expect(within(dialog).queryByRole("group", { name: "Approval options" })).toBeNull();
    act(() => store.dispatch(showKanbanStartApprovalOptionsSet(true)));
    fireEvent.click(within(dialog).getByRole("checkbox", { name: "QA manual smoke confirmation" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Kanban start task confirmation")).toBeNull();
    expect(onStartDispatcher).not.toHaveBeenCalled();
    expect(onOpenTask).not.toHaveBeenCalled();
    expect(store.getState().kanbanStartDialog).toEqual(before.kanbanStartDialog);
    expect(store.getState().workspace.summary).toEqual(before.workspace.summary);
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
    openDetails(card);
    dialog = open();
    for (const name of [
      "QA manual smoke confirmation",
      "Review/PR approval before merge",
      "Deploy/release approval",
    ]) {
      const checkbox = within(dialog).getByRole("checkbox", { name });
      expect(checkbox).not.toBeChecked();
      fireEvent.click(checkbox);
    }

    await waitFor(() => expect(within(dialog).getByText(/No override is selected/)).toBeDefined());
    fireEvent.click(within(dialog).getByRole("button", { name: "Choose model override" }));
    const picker = screen.getByRole("dialog", { name: "Choose Kanban Start Model" });
    fireEvent.change(within(picker).getByPlaceholderText("Filter models..."), {
      target: { value: "gpt" },
    });
    fireEvent.click(within(picker).getByText("openai/gpt-5"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Choose thinking override" }));
    const thinkingPicker = screen.getByRole("dialog", { name: "Choose Kanban Start Thinking" });
    fireEvent.click(within(thinkingPicker).getByText("high"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Start task" }));

    await waitFor(() =>
      expect(onStartDispatcher).toHaveBeenCalledExactlyOnceWith(
        dispatchableTask,
        { qaManualSmoke: true, reviewPr: true, deployRelease: true },
        {
          model: { provider: "openai", id: "gpt-5" },
          thinkingLevel: "high",
        },
      ),
    );
    expect(screen.queryByLabelText("Kanban start task confirmation")).toBeNull();
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });

  it("offers card Resume instead of Start and shows a refusal without opening Details", async () => {
    let refuse!: (error: Error) => void;
    const resume = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          refuse = reject;
        }),
    );
    const task = makeTaskSummary({
      kanban: makeKanbanMetadata({
        substate: "QA failed",
        scheduler: makeKanbanScheduler({
          runState: "blocked",
          piSession: "recorded-rpc cockpit:7",
          piSessionPath: "/fixture/card.jsonl",
        }),
      }),
    });
    renderWithProviders(
      <Board
        workspace={makePivanWorkspaceWithTasks([task])}
        onResumeDispatcher={resume}
        onStartDispatcher={onStartDispatcher}
      />,
    );
    const card = taskCard(task);
    const button = await card.findByRole("button", { name: "Resume task" });
    expect(card.queryByRole("button", { name: "Start task" })).toBeNull();
    expect(card.getByText("blocked")).toBeVisible();
    expect(card.getByText("QA failed")).toBeVisible();
    fireEvent.click(button);
    expect(resume).toHaveBeenCalledExactlyOnceWith(task);
    expect(button).toBeDisabled();
    await act(async () => refuse(new Error("Resume admission refused")));
    expect(screen.getByRole("alert")).toHaveTextContent("Resume admission refused");
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toBeEnabled();
    resume.mockResolvedValueOnce(undefined);
    openDetails(card);
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(resume).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    expect(onStartDispatcher).not.toHaveBeenCalled();
    expect(onOpenTask).not.toHaveBeenCalled();
  });

  it("does not reopen Details when Resume settles after the operator closes it", async () => {
    let finish!: () => void;
    const resume = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const task = makeTaskSummary({
      kanban: makeKanbanMetadata({
        scheduler: makeKanbanScheduler({
          piSession: "recorded-rpc cockpit:7",
          piSessionPath: "/sessions/recorded.jsonl",
        }),
      }),
    });
    renderWithProviders(
      <Board
        workspace={makePivanWorkspaceWithTasks([task])}
        onResumeDispatcher={resume}
        liveCockpitSessionIds={[]}
      />,
    );
    const card = taskCard(task);
    await card.findByText("resume available");
    const detail = openDetails(card);
    const button = detail.getByRole("button", { name: "Resume task run" });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(resume).toHaveBeenCalledExactlyOnceWith(task);
    fireEvent.click(detail.getByRole("button", { name: "Close Kanban detail" }));
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
    await act(async () => finish());
    expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  });

  it("discards a replaced lookup and requests the recorded path again on remount", async () => {
    let completeOld!: (path: string) => void;
    let completeNew!: (path: string) => void;
    vi.mocked(piRpcResolveSessionPath)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            completeOld = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            completeNew = resolve;
          }),
      )
      .mockResolvedValueOnce(null);
    const resume = vi.fn(async () => {});
    const board = (path: string) => (
      <Board
        workspace={makePivanWorkspaceWithTasks([
          makeTaskSummary({
            kanban: makeKanbanMetadata({
              scheduler: makeKanbanScheduler({
                runState: "succeeded",
                piSession: "recorded-rpc cockpit:7",
                piSessionPath: path,
              }),
            }),
          }),
        ])}
        onResumeDispatcher={resume}
        onStartDispatcher={onStartDispatcher}
      />
    );
    const old = "/fixture/old.jsonl";
    const current = "/fixture/new.jsonl";
    const view = renderWithProviders(board(old));
    view.rerender(board(current));
    await act(async () => completeOld(old));
    expect(screen.queryByRole("button", { name: "Resume task" })).toBeNull();
    expect(screen.queryByText("resume available")).toBeNull();
    await act(async () => completeNew(current));
    expect(screen.getByRole("button", { name: "Resume task" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Start task" })).toBeNull();
    view.unmount();
    await act(async () => {
      renderWithProviders(board(current));
    });
    expect(vi.mocked(piRpcResolveSessionPath).mock.calls).toEqual([[old], [current], [current]]);
    expect(screen.queryByText("resume available")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(
      within(screen.getByLabelText("Kanban task detail")).queryByRole("button", {
        name: "Resume task run",
      }),
    ).toBeNull();
    expect(resume).not.toHaveBeenCalled();
  });

  it("suppresses fresh Start for a resumable card even without a Resume callback", async () => {
    const task = makeTaskSummary({
      slug: "missing-resume-callback",
      kanban: makeKanbanMetadata({
        modeType: "Dispatcher-managed",
        scheduler: makeKanbanScheduler({
          runState: "blocked",
          piSession: "recorded-rpc cockpit:7",
          piSessionPath: "/fixture/card.jsonl",
        }),
      }),
    });
    renderWithProviders(
      <Board
        workspace={makePivanWorkspaceWithTasks([task])}
        onStartDispatcher={onStartDispatcher}
      />,
    );
    const card = screen.getByText("missing-resume-callback").closest("article")!;
    await waitFor(() => expect(within(card).getByText("resume available")).toBeDefined());
    expect(within(card).queryByRole("button", { name: "Start task" })).toBeNull();
    expect(within(card).queryByRole("button", { name: "Resume task" })).toBeNull();
  });

  it("reads Git only for Details and shows dirty state beside stored PR evidence", async () => {
    const branch = "feature";
    const name = "pivan";
    const url = "https://github.com/example/pivan/pull/5";
    const task = makeTaskSummary({
      kanban: makeKanbanMetadata({
        repositories: [
          {
            name,
            baseBranch: "main",
            featureBranch: branch,
            deployTarget: null,
            pullRequests: [
              { number: 5, url, state: "clean", ci: "green", taskLink: "/ws/other/checklist.md" },
            ],
          },
        ],
      }),
    });
    const observed: GitRepoStatus = {
      repoRoot: "/ws/worktrees/pivan/feature",
      displayName: `${name} / ${branch}`,
      rootKind: "feature-worktree",
      rootKindLabel: "Feature worktree",
      repoName: name,
      worktreeName: branch,
      branch,
      upstream: "origin/feature",
      aheadBy: 1,
      behindBy: 0,
      files: [{ path: "/ws/src/file.ts", repoRelativePath: "src/file.ts", status: "M" }],
    };
    vi.mocked(listAllGitChanges).mockResolvedValueOnce([observed]);
    const workspace = makePivanWorkspaceWithTasks([task]);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    renderWithProviders(<Board workspace={workspace} />, { store });
    expect(listAllGitChanges).not.toHaveBeenCalled();
    const card = taskCard(task);
    expect(card.queryByText("1 dirty file")).toBeNull();
    const detail = openDetails(card);
    const branchContext = within(detail.getByLabelText("Repository branch context"));
    expect(await branchContext.findByText("1 dirty file")).toBeVisible();
    expect(branchContext.getByText(/pivan \/ feature · Feature worktree/)).toBeVisible();
    expect(branchContext.getByText(/base main · 1 PR/)).toBeVisible();
    const evidence = within(detail.getByRole("region", { name: "PR/CI section" }));
    const link = evidence.getByRole("link", { name: url });
    expect(link).toHaveAttribute("href", url);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(evidence.getByLabelText("Repository PR and CI evidence")).toHaveTextContent(
      "review clean · CI green",
    );
    expect(detail.queryByText(/\/ws\/other\/checklist\.md/)).toBeNull();
    expect(detail.queryByLabelText("Current blockers and gates")).toBeNull();
  });

  it("opens details from cards and artifacts from the detail rail without cockpit navigation", () => {
    const task = makeTaskSummary({ hasTechSpec: true });
    renderWorkspace(makePivanWorkspaceWithTasks([task]));
    const projectionCard = screen.getByText(task.slug).closest("article")!;

    fireEvent.click(screen.getByText(task.slug));
    expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
    expect(onOpenTask).not.toHaveBeenCalled();

    expect(within(projectionCard).queryByText("Expand")).toBeNull();
    expect(within(projectionCard).queryByText("Checklist")).toBeNull();

    const detail = screen.getByLabelText("Kanban task detail");
    expect(within(detail).queryByRole("button", { name: "Open cockpit" })).toBeNull();
    expect(onOpenTask).not.toHaveBeenCalled();

    fireEvent.click(within(detail).getByText("Checklist"));
    expect(onOpenArtifact).toHaveBeenCalledWith(task, "checklist.md");
    fireEvent.click(within(detail).getByRole("button", { name: "Tech Spec" }));
    expect(onOpenArtifact).toHaveBeenLastCalledWith(task, "tech-spec.md");
  });
});
