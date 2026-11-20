import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StrictMode } from "react";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { listAllGitChanges } from "../services/git";
import {
  computeFileWatchRoutes,
  isGitSurfaceLive,
} from "../features/workspace/domain/fileWatcherRoutes";
import { gitSlice } from "../features/git/state/gitSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { loadAllGitStatus } from "../features/git/commands";
import type { GitRepoStatus } from "../shared/git";
import {
  createTestStore,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";
import { renderWithProviders } from "./test-utils";

vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn() }));
const root: GitRepoStatus = {
  repoRoot: "/fixtures/worktrees/pivan/task/example",
  repoName: "pivan",
  displayName: "pivan / task/example",
  rootKind: "feature-worktree",
  rootKindLabel: "Feature worktree",
  worktreeName: "task-example",
  branch: "task/example",
  upstream: null,
  aheadBy: null,
  behindBy: null,
  files: [],
};
const task = makeTaskSummary({
  kanban: makeKanbanMetadata({
    repositories: [
      {
        name: "pivan",
        featureBranch: "task/example",
        baseBranch: "main",
        deployTarget: null,
        pullRequests: [
          {
            number: 885,
            url: "https://github.com/example/pivan/pull/885",
            state: "merged",
            ci: "passed",
            taskLink: null,
          },
        ],
      },
    ],
  }),
});
const workspace = makePivanWorkspaceWithTasks([task]);
const card = deriveKanbanCards(workspace.epics)[0];

beforeEach(() => {
  vi.mocked(listAllGitChanges).mockReset().mockResolvedValue([root]);
});

describe.each(["kanban", "cockpit"] as const)("%s direct Details inventory", (mode) => {
  it("loads clean roots without Diff, refreshes dirty/missing roots, retains PR and selection", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(gitSlice.actions.gitDiffPathSelected("/keep-selected"));
    const { unmount } = renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      { store },
    );
    await screen.findByText("Working tree clean");
    expect(listAllGitChanges).toHaveBeenCalledWith(true);
    expect(store.getState().git.allReposGitStatus).toEqual([]);
    expect(isGitSurfaceLive(store.getState())).toBe(false);
    expect(
      computeFileWatchRoutes(
        { kind: "directory-changed", path: "/fixtures/worktrees/pivan", subKind: "deleted" },
        store.getState(),
      ).refreshGitData,
    ).toBe(false);
    vi.mocked(listAllGitChanges).mockResolvedValue([
      {
        ...root,
        files: [
          { path: "/a", repoRelativePath: "a", status: "M" },
          { path: "/b", repoRelativePath: "b", status: "??" },
        ],
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace Git context" }));
    await screen.findByText("2 dirty files");
    vi.mocked(listAllGitChanges).mockResolvedValue([
      { ...root, branch: "main", rootKind: "canonical-clone" },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace Git context" }));
    await screen.findByText("Task worktree unavailable");
    expect(
      screen.getAllByRole("link", { name: "https://github.com/example/pivan/pull/885" }).length,
    ).toBeGreaterThan(0);
    expect(store.getState().git.selectedDiffPath).toBe("/keep-selected");
    unmount();
    expect(store.getState().git.detailsObservations).toEqual({});
  });

  it("preserves the compact refresh action and disables it while refreshing", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      { store },
    );
    await screen.findByText("Working tree clean");
    const button = screen.getByRole("button", { name: "Refresh workspace Git context" });
    expect(button).toHaveTextContent("Refresh Git context");
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveClass("secondary-button", "compact-button", "kanban-git-context-refresh");
    expect(button).toBeEnabled();
    button.focus();
    expect(button).toHaveFocus();

    let finish!: (statuses: GitRepoStatus[]) => void;
    vi.mocked(listAllGitChanges).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    fireEvent.click(button);
    await waitFor(() => expect(button).toBeDisabled());
    expect(screen.getByText("Working tree clean")).toBeVisible();
    expect(screen.getByText("pivan / task/example · Feature worktree")).toBeVisible();
    expect(screen.getByText(/Refreshing Git context/)).toBeVisible();
    fireEvent.click(button);
    expect(listAllGitChanges).toHaveBeenCalledTimes(2);
    await act(async () => finish([root]));
    await waitFor(() => expect(button).toBeEnabled());
    expect(button).toHaveTextContent("Refresh Git context");
  });

  it("marks retained clean data unknown after a failed refresh", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      { store },
    );
    await screen.findByText("Working tree clean");
    vi.mocked(listAllGitChanges).mockRejectedValue(new Error("permission denied"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace Git context" }));
    await screen.findByText(/Git status unavailable — scan failed\./);
    expect(screen.queryByText("Working tree clean")).toBeNull();
    expect(screen.queryByText("Task worktree unavailable")).toBeNull();
    expect(screen.getByText("Last known: working tree clean")).toBeVisible();
    expect(screen.getByText("pivan / task/example · Feature worktree")).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh workspace Git context" })).toBeEnabled();
  });

  it("ignores metadata, focus, elapsed time and independent live inventory publications", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const renderDetails = (value = card) => (
      <KanbanTaskDetailContent card={value} mode={mode} onOpenArtifact={vi.fn()} />
    );
    const view = renderWithProviders(renderDetails(), { store });
    await screen.findByText("Working tree clean");
    const metadata = {
      ...card.metadata!,
      repositories: card.metadata!.repositories.map((repo) => ({
        ...repo,
        baseBranch: "new-base",
        pullRequests: repo.pullRequests.map((pr) => ({ ...pr, ci: "pending" })),
      })),
    };
    view.rerender(renderDetails({ ...card, metadata }));
    fireEvent.focus(window);
    fireEvent.focus(window);
    await act(async () => {
      store.dispatch(gitSlice.actions.gitInventoryLoadStarted());
      store.dispatch(gitSlice.actions.allReposGitStatusRefreshed([]));
      store.dispatch(gitSlice.actions.allReposGitStatusLoadFailed("unrelated failure"));
    });
    expect(screen.getByText("Working tree clean")).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh workspace Git context" })).toBeEnabled();
    vi.useFakeTimers();
    try {
      await act(async () => {
        vi.advanceTimersByTime(600_000);
      });
    } finally {
      vi.useRealTimers();
    }
    expect(listAllGitChanges).toHaveBeenCalledTimes(1);
  });

  it("invalidates association without auto-read and requires explicit refresh even for A-B-A", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const details = (featureBranch: string) => (
      <KanbanTaskDetailContent
        card={{
          ...card,
          metadata: {
            ...card.metadata!,
            repositories: card.metadata!.repositories.map((repo) => ({ ...repo, featureBranch })),
          },
        }}
        mode={mode}
        onOpenArtifact={vi.fn()}
      />
    );
    const view = renderWithProviders(details("task/example"), { store });
    await screen.findByText("Working tree clean");
    view.rerender(details("task/other"));
    expect(screen.queryByText("Working tree clean")).toBeNull();
    view.rerender(details("task/example"));
    expect(screen.queryByText("Working tree clean")).toBeNull();
    expect(listAllGitChanges).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace Git context" }));
    await screen.findByText("Working tree clean");
    expect(listAllGitChanges).toHaveBeenCalledTimes(2);
  });

  it("keeps initial failures unknown and retries only on explicit request", async () => {
    vi.mocked(listAllGitChanges).mockRejectedValueOnce(new Error("initial read denied"));
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      { store },
    );
    await screen.findAllByText(/initial read denied/);
    expect(screen.getByText("Git status unavailable — scan failed")).toBeVisible();
    expect(screen.queryByText("Task worktree unavailable")).toBeNull();
    expect(listAllGitChanges).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh workspace Git context" }));
    await screen.findByText("Working tree clean");
  });

  it("Resources refresh changes live facts without advancing Workspace context", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    renderWithProviders(
      <KanbanTaskDetailContent card={card} mode={mode} onOpenArtifact={vi.fn()} />,
      { store },
    );
    await screen.findByText("Working tree clean");
    vi.mocked(listAllGitChanges).mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: /Refresh resources/i }));
    await waitFor(() => expect(store.getState().git.inventory.statuses).toEqual([]));
    expect(screen.getByText("Working tree clean")).toBeVisible();
    expect(screen.getByText("pivan / task/example · Feature worktree")).toBeVisible();
  });
});

it("does not mistake live coalescing for Details completion or overwrite a newer live publication", async () => {
  let finishLive!: (statuses: GitRepoStatus[]) => void;
  let finishDetails!: (statuses: GitRepoStatus[]) => void;
  vi.mocked(listAllGitChanges)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishLive = resolve;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishDetails = resolve;
      }),
    );
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const liveRequest = store.dispatch(loadAllGitStatus({ background: true }));
  renderWithProviders(<KanbanTaskDetailContent card={card} onOpenArtifact={vi.fn()} />, { store });
  await waitFor(() => expect(listAllGitChanges).toHaveBeenCalledTimes(2));
  const button = screen.getByRole("button", { name: "Refresh workspace Git context" });
  expect(button).toBeDisabled();
  expect(screen.queryByText("No matching git root")).toBeNull();
  await act(async () => {
    finishLive([]);
    await liveRequest;
  });
  expect(button).toBeDisabled();
  await act(async () => finishDetails([root]));
  await screen.findByText("Working tree clean");
  expect(store.getState().git.inventory.statuses).toEqual([]);
});

it("rejects task A-B-A and close/reopen completions while two mounted surfaces remain independent", async () => {
  const completions: Array<(statuses: GitRepoStatus[]) => void> = [];
  vi.mocked(listAllGitChanges).mockImplementation(
    () =>
      new Promise((resolve) => {
        completions.push(resolve);
      }),
  );
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const details = (path: string) => (
    <KanbanTaskDetailContent
      card={{ ...card, task: { ...card.task, path } }}
      onOpenArtifact={vi.fn()}
    />
  );
  const view = renderWithProviders(details(task.path), { store });
  await waitFor(() => expect(completions).toHaveLength(1));
  view.rerender(details(`${task.path}-b`));
  await waitFor(() => expect(completions).toHaveLength(2));
  view.rerender(details(task.path));
  await waitFor(() => expect(completions).toHaveLength(3));
  await act(async () => {
    completions[0]([root]);
    completions[1]([root]);
  });
  expect(screen.queryByText("Working tree clean")).toBeNull();
  view.unmount();
  const both = renderWithProviders(
    <>
      <div data-testid="kanban">{details(task.path)}</div>
      <div data-testid="cockpit">
        <KanbanTaskDetailContent card={card} mode="cockpit" onOpenArtifact={vi.fn()} />
      </div>
    </>,
    { store },
  );
  await waitFor(() => expect(completions).toHaveLength(5));
  await act(async () => {
    completions[2]([root]);
    completions[3]([root]);
  });
  expect(within(screen.getByTestId("kanban")).getByText("Working tree clean")).toBeVisible();
  expect(within(screen.getByTestId("cockpit")).queryByText("Working tree clean")).toBeNull();
  await act(async () => completions[4]([]));
  expect(
    within(screen.getByTestId("cockpit")).getByText("Task worktree unavailable"),
  ).toBeVisible();
  expect(Object.keys(store.getState().git.detailsObservations)).toHaveLength(2);
  both.unmount();
  expect(store.getState().git.detailsObservations).toEqual({});
});

it("rejects Details workspace A-B-A results, including success/failure after reopening", async () => {
  const completions: Array<{
    resolve: (statuses: GitRepoStatus[]) => void;
    reject: (error: Error) => void;
  }> = [];
  vi.mocked(listAllGitChanges).mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        completions.push({ resolve, reject });
      }),
  );
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  renderWithProviders(<KanbanTaskDetailContent card={card} onOpenArtifact={vi.fn()} />, { store });
  await waitFor(() => expect(completions).toHaveLength(1));
  act(() => {
    store.dispatch(workspaceLoaded({ ...workspace, root: "/another-workspace" }));
  });
  await waitFor(() => expect(completions).toHaveLength(2));
  act(() => {
    store.dispatch(workspaceLoaded(workspace));
  });
  await waitFor(() => expect(completions).toHaveLength(3));
  await act(async () => {
    completions[0].resolve([root]);
    completions[1].reject(new Error("obsolete"));
  });
  expect(screen.queryByText("Working tree clean")).toBeNull();
  expect(screen.queryByText(/obsolete/)).toBeNull();
  await act(async () => completions[2].resolve([root]));
  await screen.findByText("Working tree clean");
});

it("admits exactly one initial read through development StrictMode effect replay", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const view = renderWithProviders(
    <StrictMode>
      <KanbanTaskDetailContent card={card} onOpenArtifact={vi.fn()} />
    </StrictMode>,
    { store },
  );
  await screen.findByText("Working tree clean");
  expect(listAllGitChanges).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(store.getState().git.detailsObservations).toEqual({});
});

it("rejects old workspace results even after switching away and back", async () => {
  let finish!: (statuses: GitRepoStatus[]) => void;
  vi.mocked(listAllGitChanges)
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValue([]);
  const store = createTestStore();
  store.dispatch(workspaceLoaded(workspace));
  const request = store.dispatch(loadAllGitStatus({ background: true }));
  store.dispatch(workspaceLoaded({ ...workspace, root: "/another-workspace" }));
  store.dispatch(workspaceLoaded(workspace));
  await act(async () => {
    finish([root]);
    await request;
  });
  expect(listAllGitChanges).toHaveBeenCalledTimes(2);
  expect(store.getState().git.inventory).toEqual({ statuses: [], phase: "ready", error: null });
});

it("keeps harness divergence in legacy projection but excludes ordinary clean roots", async () => {
  const store = createTestStore();
  vi.mocked(listAllGitChanges).mockResolvedValue([
    root,
    { ...root, repoRoot: "/workspace", rootKind: "harness-control", aheadBy: 1 },
  ]);
  await store.dispatch(loadAllGitStatus());
  await waitFor(() => expect(store.getState().git.inventory.statuses).toHaveLength(2));
  expect(store.getState().git.allReposGitStatus).toHaveLength(1);
  expect(store.getState().git.allReposGitStatus?.[0].repoRoot).toBe("/workspace");
});
