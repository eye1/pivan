import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { createTestStore } from "./factories";
import { TaskCockpitGitStateTab } from "../features/cockpit/ui/TaskCockpitGitStateTab";
import { isGitSurfaceLive } from "../features/workspace/domain/fileWatcherRoutes";
import { observeGitComparison, readGitComparisonFile } from "../services/git";
import {
  comparisonOpened,
  comparisonClosed,
  allReposGitStatusLoaded,
  allReposGitStatusRefreshed,
  comparisonFileSelected,
  comparisonModeChanged,
  comparisonInvalidated,
  comparisonMetadataChanged,
} from "../features/git/state/gitSlice";
import { readTaskComparisons, readTaskComparisonContent } from "../features/git/state/gitThunks";
import type { GitComparison, GitComparisonContent, GitComparisonEntry } from "../shared/git";

vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  observeGitComparison: vi.fn(),
  readGitComparisonFile: vi.fn(),
}));
vi.mock("../shared/ui/ReadOnlyDiffViewer", () => ({
  ReadOnlyDiffViewer: ({ original, modified }: { original: string; modified: string }) => (
    <pre data-testid="comparison-content">
      {original} → {modified}
    </pre>
  ),
}));
const entry: GitComparisonEntry = { path: "same.txt", oldPath: null, status: "M", scope: "branch" };
function observation(overrides: Partial<GitComparison> = {}): GitComparison {
  return {
    root: "/repo",
    branch: "feature",
    head: "a".repeat(40),
    target: {
      repository: "o/r",
      reference: "refs/remotes/origin/release",
      source: "PR #7",
      confirmed: true,
      sha: "b".repeat(40),
      mergeBase: "c".repeat(40),
    },
    metadataPaths: [
      "/primary/.git/worktrees/feature/index",
      "/primary/.git/worktrees/feature/HEAD",
      "/primary/.git/refs/heads/feature",
      "/primary/.git/refs/remotes/origin/main",
      "/primary/.git/packed-refs",
    ],
    branchError: null,
    branchEntries: [entry],
    localEntries: [
      { ...entry, scope: "staged" },
      { ...entry, scope: "unstaged" },
    ],
    branchLimited: false,
    localLimited: false,
    observedAt: 1,
    ...overrides,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function mount(value = observation()) {
  vi.mocked(observeGitComparison).mockResolvedValue(value);
  const store = createTestStore();
  const reveal = vi.fn();
  const result = render(
    <Provider store={store}>
      <TaskCockpitGitStateTab
        taskPath="/task"
        roots={[{ root: "/repo", base: "main" }]}
        view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["o/r"] }}
        onRevealFile={reveal}
      />
    </Provider>,
  );
  return { ...result, store, reveal };
}
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readGitComparisonFile).mockResolvedValue({
    original: "base",
    modified: "feature",
    notice: null,
  });
});
afterEach(cleanup);

describe("task comparison acquisition and presentation", () => {
  it("keeps committed clean-tree files, loads only selected content, and separates same-path local scopes", async () => {
    const { store, reveal } = mount();
    await screen.findByRole("button", { name: "Branch changes (1)" });
    expect(screen.getByText(/origin\/release…feature/)).toBeTruthy();
    expect(screen.getByText(/Conflicts: Unknown/)).toBeTruthy();
    expect(readGitComparisonFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    await screen.findByTestId("comparison-content");
    expect(readGitComparisonFile).toHaveBeenLastCalledWith(observation(), entry);
    expect(store.getState().git.selectedDiffPath).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Uncommitted changes (1)" }));
    expect(screen.queryByTestId("comparison-content")).toBeNull();
    const stagedRow = screen.getByRole("button", { name: "same.txt · HEAD → Index" });
    expect(stagedRow.textContent).toContain("M · Staged");
    expect(stagedRow.textContent).not.toContain("HEAD → Index");
    fireEvent.click(screen.getByRole("button", { name: "same.txt · Index → Disk" }));
    await waitFor(() =>
      expect(readGitComparisonFile).toHaveBeenLastCalledWith(observation(), {
        ...entry,
        scope: "unstaged",
      }),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Reveal same.txt in Files" })[0]);
    expect(reveal).toHaveBeenCalledWith({
      path: "/repo/same.txt",
      repoRelativePath: "same.txt",
      status: "",
    });
    expect(Object.keys(store.getState().tabs.byId).some((id) => id.startsWith("git-diff:"))).toBe(
      false,
    );
  });
  it("keeps the selected review mounted and interactive throughout a pending refresh", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    const viewer = await screen.findByTestId("comparison-content");
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "same.txt · Merge-base → HEAD" })).toBeTruthy();
    expect(screen.getByTestId("comparison-content")).toBe(viewer);
    expect(screen.queryByText("Pick a changed file")).toBeNull();
    await act(async () => pending.resolve(observation({ observedAt: 2 })));
    expect(await screen.findByTestId("comparison-content")).toBe(viewer);
  });

  it("labels partial repository association and its incomplete counts", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    render(
      <Provider store={createTestStore()}>
        <TaskCockpitGitStateTab
          taskPath="/partial-task"
          roots={[{ root: "/repo", base: "main" }]}
          view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["o/r", "missing"] }}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    await screen.findByRole("button", { name: "Branch changes (1+ / incomplete)" });
    expect(screen.getByText(/1 recorded repository has no unique matching checkout/)).toBeTruthy();
  });

  it("explains local scope once and keeps empty-root copy repository-scoped", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) =>
      observation({ root, localEntries: [] }),
    );
    render(
      <Provider store={createTestStore()}>
        <TaskCockpitGitStateTab
          taskPath="/multi"
          roots={[
            { root: "/repo", base: "main" },
            { root: "/second", base: "release" },
          ]}
          view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["one", "two"] }}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Uncommitted changes (0)" }));
    expect(screen.getAllByText(/Unsaved editor buffers are not disk content/)).toHaveLength(1);
    expect(screen.getAllByText("No uncommitted changes")).toHaveLength(2);
  });

  it("never presents initial unknown or unavailable comparisons as proven empty", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
    const store = createTestStore();
    render(
      <Provider store={store}>
        <TaskCockpitGitStateTab
          taskPath="/task"
          roots={[{ root: "/repo", base: "main" }]}
          view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["o/r"] }}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    expect(screen.getByText("Reading comparison…")).toBeTruthy();
    expect(screen.queryByText("Pick a changed file")).toBeNull();
    await act(async () =>
      pending.resolve(
        observation({ target: null, branchError: "Provider unavailable", branchEntries: [] }),
      ),
    );
    await screen.findByText(/Branch comparison unavailable/);
    expect(screen.queryByText("0 files")).toBeNull();
    expect(screen.queryByText("No changed files.")).toBeNull();
    expect(screen.queryByText("No new files.")).toBeNull();
  });
  it("offers a direct accessible Uncommitted action for valid empty local implementation", async () => {
    mount(
      observation({
        branchEntries: [],
        target: {
          ...observation().target!,
          source: "Recorded base · unpublished branch",
          confirmed: false,
        },
      }),
    );
    await screen.findByText("No committed changes yet");
    fireEvent.click(screen.getByRole("button", { name: "View Uncommitted changes" }));
    expect(screen.getByRole("button", { name: "same.txt · HEAD → Index" })).toBeTruthy();
  });
  it("shows unavailable target independently and keeps Uncommitted usable", async () => {
    mount(observation({ target: null, branchError: "Provider unavailable", branchEntries: [] }));
    await screen.findByText("Branch comparison unavailable");
    expect(screen.getByText("Provider unavailable")).toBeTruthy();
    expect(screen.queryByText("No committed branch changes")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Uncommitted changes (1)" }));
    expect(screen.getByRole("button", { name: "same.txt · HEAD → Index" })).toBeTruthy();
  });
  it("bounds initial list rendering and visibly labels incomplete and last-known facts", async () => {
    mount(
      observation({
        target: { ...observation().target!, confirmed: false },
        branchLimited: true,
        branchEntries: Array.from({ length: 200 }, (_, i) => ({ ...entry, path: `file-${i}` })),
      }),
    );
    await screen.findByRole("button", { name: /Branch changes \(200\+ \/ incomplete\)/ });
    expect(screen.getByText(/Last-known \/ unconfirmed/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Merge-base → HEAD$/ })).toHaveLength(100);
    fireEvent.click(screen.getByRole("button", { name: "Show more files" }));
    expect(screen.getAllByRole("button", { name: /Merge-base → HEAD$/ })).toHaveLength(200);
  });
  it("rejects same-path mode switches and ABA selection completions while bounding selected reads", async () => {
    const first = deferred<GitComparisonContent>();
    vi.mocked(readGitComparisonFile).mockReturnValueOnce(first.promise);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Uncommitted changes (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "same.txt · HEAD → Index" }));
    expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
    await act(async () =>
      first.resolve({ original: "wrong", modified: "stale branch", notice: null }),
    );
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/stale branch/)).toBeNull();
  });
});

describe("comparison context safety", () => {
  it("stays idle across unrelated workspace/ref/focus publications and admits only bound worktree metadata", async () => {
    const { store } = mount();
    await screen.findByRole("button", { name: "Branch changes (1)" });
    vi.useFakeTimers();
    try {
      const contextId = Object.keys(store.getState().git.comparisonContexts)[0];
      const before = store.getState().git.comparisonContexts[contextId];
      act(() => {
        for (let i = 0; i < 25; i++) {
          store.dispatch(comparisonMetadataChanged("/workspace/.git/index"));
          store.dispatch(comparisonMetadataChanged("/primary/.git/refs/heads/other"));
          store.dispatch(comparisonMetadataChanged("/repo/.git/refs/heads/other"));
          store.dispatch(allReposGitStatusRefreshed([]));
          window.dispatchEvent(new Event("focus"));
        }
      });
      await act(async () => vi.advanceTimersByTimeAsync(30_000));
      expect(store.getState().git.comparisonContexts[contextId]).toBe(before);
      expect(observeGitComparison).toHaveBeenCalledTimes(1);
      act(() => {
        for (let i = 0; i < 30; i++)
          store.dispatch(comparisonMetadataChanged("/primary/.git/worktrees/feature/index"));
      });
      await act(async () => vi.advanceTimersByTimeAsync(50));
      expect(observeGitComparison).toHaveBeenCalledTimes(2);
      expect(observeGitComparison).toHaveBeenLastCalledWith("/repo", "main", false);
      await act(async () => vi.advanceTimersByTimeAsync(30_000));
      expect(observeGitComparison).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not postpone acquisition indefinitely under continuous pre-read hints", async () => {
    const { store } = mount();
    await screen.findByRole("button", { name: "Branch changes (1)" });
    vi.useFakeTimers();
    try {
      for (let i = 0; i < 15; i++) {
        act(() => {
          store.dispatch(comparisonInvalidated("/repo/same.txt"));
        });
        await act(async () => vi.advanceTimersByTimeAsync(20));
      }
      expect(observeGitComparison).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("leaves idle and unchanged facts stable while explicit relevant invalidations retain freshness", () => {
    const store = createTestStore();
    store.dispatch(allReposGitStatusLoaded([]));
    const idle = store.getState().git;
    store.dispatch(allReposGitStatusRefreshed([]));
    expect(store.getState().git).toEqual(idle);
    store.dispatch(comparisonOpened("ctx"));
    const context = store.getState().git.comparisonContexts.ctx;
    store.dispatch(allReposGitStatusRefreshed([]));
    expect(store.getState().git.comparisonContexts.ctx).toBe(context);
    store.dispatch(comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(
      context.invalidationRevision + 1,
    );
    store.dispatch(comparisonClosed("ctx"));
    const closed = store.getState().git;
    store.dispatch(allReposGitStatusRefreshed([]));
    expect(store.getState().git).toEqual(closed);
  });
  it("does not publish a read into a closed/reopened context and deduplicates metadata", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
    const store = createTestStore();
    store.dispatch(comparisonOpened("ctx"));
    const args = {
      contextId: "ctx",
      roots: [{ root: "/repo", base: "main" }],
      refreshTarget: true,
    };
    const request = store.dispatch(readTaskComparisons(args));
    await store.dispatch(readTaskComparisons(args));
    expect(observeGitComparison).toHaveBeenCalledTimes(1);
    store.dispatch(comparisonClosed("ctx"));
    store.dispatch(comparisonOpened("ctx"));
    pending.resolve(observation());
    await request;
    expect(store.getState().git.comparisonContexts.ctx.observations).toEqual([]);
  });
  it("rejects an ABA result even when the same entry is selected again", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    const pending = deferred<GitComparisonContent>();
    vi.mocked(readGitComparisonFile).mockReturnValue(pending.promise);
    const store = createTestStore();
    store.dispatch(comparisonOpened("ctx"));
    await store.dispatch(
      readTaskComparisons({
        contextId: "ctx",
        roots: [{ root: "/repo", base: "main" }],
        refreshTarget: true,
      }),
    );
    const select = { contextId: "ctx", selected: { root: "/repo", entry } };
    store.dispatch(comparisonFileSelected(select));
    const read = store.dispatch(readTaskComparisonContent("ctx"));
    store.dispatch(comparisonModeChanged({ contextId: "ctx", mode: "local" }));
    store.dispatch(comparisonModeChanged({ contextId: "ctx", mode: "branch" }));
    store.dispatch(comparisonFileSelected(select));
    pending.resolve({ original: "old", modified: "stale", notice: null });
    await read;
    expect(store.getState().git.comparisonContexts.ctx.content).toBeNull();
  });
  it("activates only the existing narrow Git metadata interest while mounted", () => {
    expect(
      isGitSurfaceLive({
        tabs: { byId: {} },
        workspace: { summary: null, expandedPaths: [] },
        git: { comparisonContexts: { ctx: {} } },
      }),
    ).toBe(true);
    expect(
      isGitSurfaceLive({ tabs: { byId: {} }, workspace: { summary: null, expandedPaths: [] } }),
    ).toBe(false);
  });
});
