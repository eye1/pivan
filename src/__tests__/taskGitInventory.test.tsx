import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
    expect(isGitSurfaceLive(store.getState())).toBe(true);
    expect(
      computeFileWatchRoutes(
        { kind: "directory-changed", path: "/fixtures/worktrees/pivan", subKind: "deleted" },
        store.getState(),
      ).refreshGitData,
    ).toBe(true);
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
    expect(store.getState().git.detailsConsumers).toBe(0);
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
    await screen.findByText("Git status unavailable — scan failed");
    expect(screen.queryByText("Working tree clean")).toBeNull();
    expect(screen.queryByText("Task worktree unavailable")).toBeNull();
  });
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
