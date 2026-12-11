import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { StrictMode } from "react";
import { createTestStore, makeKanbanMetadata, makeWorkspaceSummary } from "./factories";
import { TaskCockpitTabs } from "../features/cockpit/ui/TaskCockpitShell";
import {
  buildTaskGitStateView,
  taskComparisonBadge,
  taskComparisonRoots,
} from "../features/git/domain/taskGitState";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { TaskCockpitGitStateTab } from "../features/cockpit/ui/TaskCockpitGitStateTab";
import { useTaskComparisons } from "../features/git/hooks/useTaskGitInventory";
import { isGitSurfaceLive } from "../features/workspace/domain/fileWatcherRoutes";
import {
  observeChangeSize,
  observeGitComparison,
  observeLocalGitComparison,
  readGitComparisonFile,
} from "../services/git";
import {
  comparisonOpened,
  comparisonClosed,
  allReposGitStatusLoaded,
  allReposGitStatusRefreshed,
  comparisonFileSelected,
  comparisonDefaultSelected,
  comparisonInvalidated,
  comparisonMetadataChanged,
  comparisonReviewChanged,
} from "../features/git/state/gitSlice";
import { readTaskComparisons, readTaskComparisonContent } from "../features/git/state/gitThunks";
import type { GitComparison, GitComparisonContent, GitComparisonEntry } from "../shared/git";

vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  observeGitComparison: vi.fn(),
  observeLocalGitComparison: vi.fn(),
  readGitComparisonFile: vi.fn(),
  observeChangeSize: vi.fn(),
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
    <Provider stabilityCheck="always" store={store}>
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
  vi.mocked(observeLocalGitComparison).mockImplementation(async () => {
    const value: GitComparison = await vi.mocked(observeGitComparison).mock.results.at(-1)!.value;
    return { ...value, target: null, branchEntries: [], branchError: "Branch validation pending" };
  });
  vi.mocked(readGitComparisonFile).mockResolvedValue({
    original: "base",
    modified: "feature",
    notice: null,
  });
  vi.mocked(observeChangeSize)
    .mockReset()
    .mockImplementation(() => new Promise(() => {}));
});
afterEach(cleanup);

const badgeMetadata = makeKanbanMetadata({
  repositories: [
    {
      name: "o/r",
      baseBranch: "main",
      featureBranch: "feature",
      deployTarget: null,
      pullRequests: [],
    },
  ],
});

function BadgeLifetimeHarness({ visible }: { visible: boolean }) {
  const roots = [{ root: "/repo", base: "main" }];
  const comparison = useTaskComparisons("/task", roots, true, visible);
  return (
    <>
      <TaskCockpitTabs
        activeTab={visible ? "git" : "general"}
        hasAssignedTask
        tabAvailability={{ techSpec: false, friction: true, smoke: true, git: true }}
        gitBadgeCount={taskComparisonBadge(badgeMetadata, roots, comparison.context, false)}
        frictionBadgeCount={0}
        smokeBadgeCount={0}
        checklistProgress={null}
        onSelectTab={() => {}}
      />
      <TaskCockpitGitStateTab
        taskPath="/task"
        roots={roots}
        active={visible}
        comparison={comparison}
        view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["o/r"] }}
        onRevealFile={() => {}}
      />
    </>
  );
}

describe("task comparison acquisition and presentation", () => {
  it.each([
    ["working-tree", "Current image — saved working tree"],
    ["index", "Current image — index"],
    ["feature-head", "Current image — feature HEAD"],
    ["head", "Deleted image — HEAD version"],
    ["deleted-index", "Deleted image — index version"],
    ["merge-base", "Deleted image — merge-base version"],
  ] as const)(
    "carries %s image content through acquisition and the pane",
    async (source, label) => {
      vi.mocked(readGitComparisonFile).mockResolvedValue({
        original: null,
        modified: null,
        notice: null,
        preview: { kind: "image", source, mime: "image/png", data: "aW1hZ2U=" },
      });
      mount(observation({ localEntries: [], branchEntries: [{ ...entry, path: "icon.png" }] }));
      const image = await screen.findByRole("img", { name: `icon.png — ${label}` });
      expect(image).toHaveAttribute("src", "data:image/png;base64,aW1hZ2U=");
      expect(image).toHaveAccessibleName(`icon.png — ${label}`);
      expect(screen.queryByText("Diff not loaded")).toBeNull();
      expect(screen.queryByTestId("comparison-content")).toBeNull();
    },
  );

  it.each(["unsupported", "too-large", "invalid", "unreadable", "missing"] as const)(
    "renders %s fallback once without a misleading diff error",
    async (reason) => {
      vi.mocked(readGitComparisonFile).mockResolvedValue({
        original: null,
        modified: null,
        notice: null,
        preview: { kind: "fallback", reason, message: `Preview ${reason}` },
      });
      mount();
      expect(await screen.findAllByText(`Preview ${reason}`)).toHaveLength(1);
      expect(screen.queryByText("Diff not loaded")).toBeNull();
      expect(screen.queryByTestId("comparison-content")).toBeNull();
    },
  );

  it("does not publish a stale image after selecting another comparison", async () => {
    const pending = deferred<GitComparisonContent>();
    vi.mocked(readGitComparisonFile)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValue({ original: "base", modified: "current text", notice: null });
    const a = { ...entry, path: "image.png" };
    const b = { ...entry, path: "other.txt" };
    mount(observation({ localEntries: [], branchEntries: [a, b] }));
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "other.txt · Merge-base → HEAD" }));
    await act(async () =>
      pending.resolve({
        original: null,
        modified: null,
        notice: null,
        preview: { kind: "image", source: "feature-head", mime: "image/png", data: "old" },
      }),
    );
    await screen.findByText(/current text/);
    expect(document.querySelector(".git-image-preview img")).toBeNull();
    expect(screen.getByText(/current text/)).toBeTruthy();
  });

  it("labels exact roots independently of inventory order, with honest detached and missing identity", async () => {
    const roots = ["/one/shared", "/two/shared", "/three/shared"];
    const status = (root: string, repoName: string) => ({
      repoRoot: root,
      repoName,
      displayName: "shared",
      worktreeName: "shared",
      rootKind: "feature-worktree" as const,
      rootKindLabel: "Feature worktree",
      branch: "shared",
      upstream: null,
      aheadBy: null,
      behindBy: null,
      files: [],
    });
    const unavailableObservation = async (root: string) =>
      observation({
        root,
        branch: root === roots[2] ? "" : "shared",
        target: null,
        branchEntries: [],
        branchError: "Provider unavailable",
      });
    vi.mocked(observeGitComparison).mockImplementation(unavailableObservation);
    vi.mocked(observeLocalGitComparison).mockImplementation(unavailableObservation);
    render(
      <Provider stabilityCheck="always" store={createTestStore()}>
        <TaskCockpitGitStateTab
          taskPath="/labels"
          roots={roots.map((root) => ({ root, base: "main" }))}
          view={{
            status: "clean",
            changedFileCount: 0,
            repos: [status(roots[1], "Beta"), status(roots[0], "Alpha"), status(roots[2], "  ")],
            repoLabels: ["Alpha", "Beta", "unknown"],
          }}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    const a = within(await screen.findByRole("region", { name: roots[0] }));
    const b = within(await screen.findByRole("region", { name: roots[1] }));
    const c = within(await screen.findByRole("region", { name: roots[2] }));
    const alpha = a.getByRole("button", { name: "Collapse Alpha · shared" });
    const beta = b.getByRole("button", { name: "Collapse Beta · shared" });
    expect(within(alpha).getByText("Alpha")).toBeVisible();
    expect(within(beta).getByText("Beta")).toBeVisible();
    expect(within(alpha).getByText("shared")).toBeVisible();
    expect(within(beta).getByText("shared")).toBeVisible();
    expect(alpha).toHaveAttribute("title", "Collapse Alpha · shared");
    expect(
      c.getByRole("button", { name: "Collapse Unknown repository · Detached HEAD" }),
    ).toBeTruthy();
    expect(a.getByRole("heading", { name: "Committed (Unavailable)" })).toBeTruthy();
    fireEvent.click(a.getByRole("button", { name: "Collapse Alpha · shared" }));
    expect(a.getByRole("button", { name: "Expand Alpha · shared" })).toBeTruthy();
    expect(b.getByRole("heading", { name: "Uncommitted (1)" })).toBeTruthy();
  });
  it("clicking nested filename text acquires focus for real-target arrows across scopes", async () => {
    vi.mocked(readGitComparisonFile).mockImplementation(async (_comparison, selected) => ({
      original: `before ${selected.scope}`,
      modified: `after ${selected.scope}`,
      notice: null,
    }));
    mount();
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^same\.txt ·/ })).toHaveLength(3),
    );
    const rows = screen.getAllByRole("button", { name: /^same\.txt ·/ });
    const refresh = screen.getByRole("button", { name: "Refresh Git" });
    refresh.focus();
    fireEvent.click(rows[0].querySelector(".diff-file-filename")!);
    expect(document.activeElement).toBe(rows[0]);
    await waitFor(() =>
      expect(screen.getByTestId("comparison-content").textContent).toContain("after staged"),
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() =>
      expect(screen.getByTestId("comparison-content").textContent).toContain("after unstaged"),
    );
    expect(document.activeElement).toBe(rows[1]);
    expect(rows[1].getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", repeat: true });
    await waitFor(() =>
      expect(screen.getByTestId("comparison-content").textContent).toContain("after branch"),
    );
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    await waitFor(() =>
      expect(screen.getByTestId("comparison-content").textContent).toContain("after unstaged"),
    );
    expect(document.activeElement).toBe(rows[1]);
  });

  it("ArrowUp/ArrowDown selects adjacent rows by scope identity and previews them", async () => {
    mount();
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^same\.txt ·/ })).toHaveLength(3),
    );
    const rows = screen.getAllByRole("button", { name: /^same\.txt ·/ });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "same.txt · HEAD → Index",
      "same.txt · Index → Disk",
      "same.txt · Merge-base → HEAD",
    ]);
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    await waitFor(() => expect(rows[1].getAttribute("aria-pressed")).toBe("true"));
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: "ArrowDown" });
    await waitFor(() => expect(rows[2].getAttribute("aria-pressed")).toBe("true"));
    expect(rows[1].getAttribute("aria-pressed")).toBe("false");
    await waitFor(() => expect(screen.getByTestId("comparison-content")).toBeTruthy());
    fireEvent.keyDown(rows[2], { key: "ArrowDown" });
    expect(rows[2].getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(rows[2], { key: "ArrowUp" });
    await waitFor(() => expect(rows[1].getAttribute("aria-pressed")).toBe("true"));
  });

  it("arrow navigation skips collapsed repositories and Reveal actions", async () => {
    const { reveal } = mount();
    const rows = await screen.findAllByRole("button", { name: /^same\.txt ·/ });
    const revealButton = screen.getAllByRole("button", { name: /^Reveal same\.txt/ })[0];
    fireEvent.keyDown(revealButton, { key: "ArrowDown" });
    expect(rows[1].getAttribute("aria-pressed")).not.toBe("true");
    expect(reveal).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector<HTMLElement>(".diff-repo-toggle")!);
    expect(screen.queryAllByRole("button", { name: /^same\.txt ·/ })).toHaveLength(0);
  });

  it("projects connected partial and retained observations into the rail while metadata stays live", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(
      observation({ target: null, branchEntries: [], branchError: "Provider unavailable" }),
    );
    const store = createTestStore();
    const element = (visible: boolean) => (
      <Provider stabilityCheck="always" store={store}>
        <BadgeLifetimeHarness visible={visible} />
      </Provider>
    );
    const { rerender } = render(element(false));
    const git = await screen.findByRole("button", { name: "Git 1+" });
    expect(git.textContent).toBe("🌿Git1+");
    expect(readGitComparisonFile).not.toHaveBeenCalled();
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    act(() => store.dispatch(comparisonInvalidated("/repo/same.txt")));
    await screen.findByRole("button", { name: "Git 2" });
    expect(readGitComparisonFile).not.toHaveBeenCalled();
    rerender(element(true));
    await screen.findByRole("heading", { name: "Committed (1)" });
    vi.mocked(observeGitComparison).mockRejectedValueOnce(new Error("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    await screen.findByText(/Last-known \/ incomplete:.*offline/);
    expect(await screen.findByRole("button", { name: "Git 2+" })).toBe(git);
    expect(git.textContent).toBe("🌿Git2+");
    expect(screen.getByRole("button", { name: "Refresh Git" })).toBeTruthy();
  });
  it("keeps metadata live without selected-content reads while hidden and revalidates on return", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    const store = createTestStore();
    const renderPanel = (visible: boolean) => (
      <Provider stabilityCheck="always" store={store}>
        <BadgeLifetimeHarness visible={visible} />
      </Provider>
    );
    const { rerender } = render(renderPanel(false));
    await screen.findByRole("heading", { name: "Committed (1)" });
    expect(readGitComparisonFile).not.toHaveBeenCalled();
    rerender(renderPanel(true));
    fireEvent.click(await screen.findByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    await screen.findByTestId("comparison-content");
    rerender(renderPanel(false));
    await waitFor(() => {
      const current = Object.values(store.getState().git.comparisonContexts)[0];
      expect(current.requestId || current.targetRequestId || current.contentRequestId).toBeFalsy();
    });
    const reads = vi.mocked(readGitComparisonFile).mock.calls.length;
    const scans = vi.mocked(observeGitComparison).mock.calls.length;
    act(() => store.dispatch(comparisonInvalidated("/repo/same.txt")));
    await waitFor(() =>
      expect(vi.mocked(observeGitComparison).mock.calls.length).toBeGreaterThan(scans),
    );
    expect(readGitComparisonFile).toHaveBeenCalledTimes(reads);
    rerender(renderPanel(true));
    await waitFor(() =>
      expect(vi.mocked(readGitComparisonFile).mock.calls.length).toBeGreaterThan(reads),
    );
  });
  it("delivers local selection independently of pending provider validation and survives its completion", async () => {
    const branch = deferred<GitComparison>();
    const bytes = deferred<GitComparisonContent>();
    const { store } = mount();
    vi.mocked(observeGitComparison).mockReturnValue(branch.promise);
    vi.mocked(observeLocalGitComparison).mockResolvedValue(
      observation({ target: null, branchEntries: [], branchError: "Branch validation pending" }),
    );
    vi.mocked(readGitComparisonFile).mockReturnValue(bytes.promise);
    fireEvent.click(await screen.findByRole("button", { name: "same.txt · Index → Disk" }));
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("heading", { name: "Committed (Checking)" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Committed (0)" })).toBeNull();
    expect(Object.values(store.getState().git.comparisonContexts)[0].targetRequestId).toBeTruthy();
    await act(async () =>
      branch.resolve(
        observation({
          target: null,
          branchEntries: [],
          branchError: "Actual provider failure",
          observedAt: 2,
        }),
      ),
    );
    await screen.findByText("Actual provider failure");
    await act(async () =>
      bytes.resolve({ original: "index bytes", modified: "current local bytes", notice: null }),
    );
    expect((await screen.findByTestId("comparison-content")).textContent).toContain(
      "current local bytes",
    );
    expect(
      Object.values(store.getState().git.comparisonContexts)[0].contentObservation?.observedAt,
    ).toBe(1);
    expect(screen.getByLabelText("Git comparison activity").getAttribute("aria-busy")).toBe(
      "false",
    );
  });

  it("publishes current local bytes before a delayed provider and rejects a detached late target", async () => {
    const branch = deferred<GitComparison>();
    const { store, unmount } = mount();
    vi.mocked(observeGitComparison).mockReturnValue(branch.promise);
    vi.mocked(observeLocalGitComparison).mockResolvedValue(
      observation({ target: null, branchEntries: [], branchError: "Branch validation pending" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "same.txt · Index → Disk" }));
    expect((await screen.findByTestId("comparison-content")).textContent).toContain("feature");
    const id = Object.keys(store.getState().git.comparisonContexts)[0];
    unmount();
    await act(async () => branch.resolve(observation()));
    expect(store.getState().git.comparisonContexts[id].targetRequestId).toBeNull();
    expect(store.getState().git.comparisonContexts[id].observations[0].target).toBeNull();
  });
  it("keeps committed clean-tree files, loads only selected content, and separates same-path local scopes", async () => {
    const { store, reveal } = mount();
    await screen.findByRole("heading", { name: "Committed (1)" });
    expect(screen.getByRole("heading", { name: "Uncommitted (1)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Branch changes|Uncommitted changes/ })).toBeNull();
    expect(screen.queryByText("Read-only")).toBeNull();
    expect(screen.getByText(/origin\/release…feature/)).toBeTruthy();
    expect(screen.getByText(/Conflicts: Unknown/)).toBeTruthy();
    await screen.findByTestId("comparison-content");
    expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
    expect(readGitComparisonFile).toHaveBeenLastCalledWith(
      expect.objectContaining({ root: "/repo" }),
      { ...entry, scope: "staged" },
    );
    fireEvent.click(screen.getByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    await waitFor(() =>
      expect(readGitComparisonFile).toHaveBeenLastCalledWith(observation(), entry),
    );
    expect(store.getState().git.selectedDiffPath).toBeNull();
    expect(screen.getByTestId("comparison-content")).toBeTruthy();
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
      <Provider stabilityCheck="always" store={createTestStore()}>
        <TaskCockpitGitStateTab
          taskPath="/partial-task"
          roots={[{ root: "/repo", base: "main" }]}
          view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["o/r", "missing"] }}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    await screen.findByRole("heading", { name: "Committed (1)" });
    expect(screen.getByText(/1 recorded repository has no unique matching checkout/)).toBeTruthy();
  });

  it("keeps observed empty groups repository-scoped without redundant empty chrome", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) =>
      observation({ root, localEntries: root === "/repo" ? [] : [{ ...entry, scope: "staged" }] }),
    );
    render(
      <Provider stabilityCheck="always" store={createTestStore()}>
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
    expect(await screen.findAllByRole("heading", { name: "Committed (1)" })).toHaveLength(2);
    expect(
      within(screen.getByRole("region", { name: "/repo" })).queryByRole("region", {
        name: "Uncommitted",
      }),
    ).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "/second" })).getByRole("heading", {
        name: "Uncommitted (1)",
      }),
    ).toBeTruthy();
    expect(screen.queryByText("No uncommitted changes")).toBeNull();
  });

  it("updates empty categories through refresh while preserving the sibling selection", async () => {
    mount(observation({ localEntries: [] }));
    const branchRow = await screen.findByRole("button", { name: "same.txt · Merge-base → HEAD" });
    fireEvent.click(branchRow);
    await screen.findByTestId("comparison-content");
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    await screen.findByRole("heading", { name: "Uncommitted (1)" });
    expect(
      screen
        .getByRole("button", { name: "same.txt · Merge-base → HEAD" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    vi.mocked(observeGitComparison).mockResolvedValue(observation({ localEntries: [] }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Uncommitted" })).toBeNull());
    expect(screen.getByTestId("comparison-content")).toBeTruthy();
  });

  it("never presents initial unknown or unavailable comparisons as proven empty", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
    const store = createTestStore();
    render(
      <Provider stabilityCheck="always" store={store}>
        <TaskCockpitGitStateTab
          taskPath="/task"
          roots={[{ root: "/repo", base: "main" }]}
          view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["o/r"] }}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    expect(screen.queryByText("Reading comparison…")).toBeNull();
    expect(screen.getByLabelText("Git comparison activity").getAttribute("aria-busy")).toBe("true");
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
  it("omits a valid empty Committed section alongside local rows", async () => {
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
    await screen.findByRole("heading", { name: "Uncommitted (1)" });
    await waitFor(() =>
      expect(screen.getByLabelText("Git comparison activity").getAttribute("aria-busy")).toBe(
        "false",
      ),
    );
    expect(screen.queryByRole("region", { name: "Committed" })).toBeNull();
    expect(screen.queryByText(/Recorded base · unpublished branch/)).toBeNull();
    expect(screen.queryByText("No committed changes yet")).toBeNull();
    expect(screen.queryByRole("button", { name: "View Uncommitted changes" })).toBeNull();
    expect(screen.getByRole("button", { name: "same.txt · HEAD → Index" })).toBeTruthy();
  });
  it("omits both categories when both observations are complete and empty", async () => {
    mount(observation({ localEntries: [], branchEntries: [] }));
    await waitFor(() =>
      expect(screen.getByLabelText("Git comparison activity").getAttribute("aria-busy")).toBe(
        "false",
      ),
    );
    expect(
      screen.getByRole("button", { name: /Collapse Unknown repository · feature/ }),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Uncommitted" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Committed" })).toBeNull();
  });
  it("preserves incomplete and unconfirmed empty comparisons", async () => {
    mount(
      observation({
        branchEntries: [],
        localEntries: [],
        localLimited: true,
        target: { ...observation().target!, confirmed: false },
      }),
    );
    await screen.findByText(/Last-known \/ unconfirmed/);
    expect(screen.getByRole("heading", { name: "Uncommitted (0+) · incomplete" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Committed (0)" })).toBeTruthy();
  });
  it("shows unavailable target independently and keeps Uncommitted usable", async () => {
    mount(observation({ target: null, branchError: "Provider unavailable", branchEntries: [] }));
    await screen.findByText("Branch comparison unavailable");
    expect(screen.getByText("Provider unavailable")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Committed (0)" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Uncommitted (1)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "same.txt · HEAD → Index" })).toBeTruthy();
  });
  it("orders Uncommitted as one A–Z filename list with status labels, and the default follows it", async () => {
    mount(
      observation({
        branchEntries: [],
        localEntries: [
          { path: "src/piAuth.ts", oldPath: null, status: "M", scope: "unstaged" },
          { path: "about.ts", oldPath: null, status: "A", scope: "staged" },
          { path: "eslint.config.mjs", oldPath: null, status: "??", scope: "untracked" },
          { path: "docs/file10.md", oldPath: null, status: "M", scope: "unstaged" },
          { path: "docs/file2.md", oldPath: null, status: "M", scope: "unstaged" },
        ],
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /·/ }).length).toBeGreaterThan(0),
    );
    const labels = screen
      .getAllByRole("button", { name: /·/ })
      .map((row) => row.getAttribute("aria-label"))
      .filter((label) => /· (HEAD|Index|New on disk|Merge-base)/.test(label ?? ""));
    expect(labels).toEqual([
      "about.ts · HEAD → Index",
      "eslint.config.mjs · New on disk",
      "docs/file2.md · Index → Disk",
      "docs/file10.md · Index → Disk",
      "src/piAuth.ts · Index → Disk",
    ]);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^about\.ts ·/ }).getAttribute("aria-pressed"),
      ).toBe("true"),
    );
    const rowsByName = screen.getAllByRole("button", {
      name: /· (HEAD|Index|New on disk|Merge-base)/,
    });
    rowsByName[0].focus();
    fireEvent.keyDown(rowsByName[0], { key: "ArrowDown" });
    await waitFor(() => expect(rowsByName[1].getAttribute("aria-pressed")).toBe("true"));
  });

  it("Show more windows over sorted names, so the first page holds the earliest A–Z paths", async () => {
    const paths = Array.from({ length: 120 }, (_, i) => `z${String(119 - i).padStart(3, "0")}.ts`);
    mount(
      observation({
        branchEntries: [],
        localEntries: [
          ...paths.map((path) => ({ ...entry, path, scope: "unstaged" as const })),
          { ...entry, path: "aaa.ts", scope: "unstaged" as const },
        ],
      }),
    );
    await screen.findByRole("button", { name: /^aaa\.ts ·/ });
    expect(screen.getAllByRole("button", { name: /· Index → Disk$/ })).toHaveLength(100);
    expect(screen.queryByRole("button", { name: /^z119\.ts ·/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Show more files" }));
    expect(screen.getByRole("button", { name: /^z119\.ts ·/ })).toBeTruthy();
  });

  it("bounds initial list rendering and visibly labels incomplete and last-known facts", async () => {
    mount(
      observation({
        target: { ...observation().target!, confirmed: false },
        branchLimited: true,
        branchEntries: Array.from({ length: 200 }, (_, i) => ({ ...entry, path: `file-${i}` })),
      }),
    );
    await screen.findByRole("heading", { name: "Committed (200+) · incomplete" });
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
    fireEvent.click(screen.getByRole("button", { name: "same.txt · HEAD → Index" }));
    expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
    await act(async () =>
      first.resolve({ original: "wrong", modified: "stale branch", notice: null }),
    );
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/stale branch/)).toBeNull();
  });
});

describe("same-repository allocations (T1793)", () => {
  const allocations = makeKanbanMetadata({
    repositories: [
      {
        name: "pivan",
        baseBranch: "main",
        featureBranch: "task/allocation-a",
        deployTarget: null,
        pullRequests: [],
      },
      {
        name: "pivan",
        baseBranch: "release",
        featureBranch: "task/allocation-b",
        deployTarget: null,
        pullRequests: [],
      },
    ],
  });
  const status = (leaf: string, branch: string) => ({
    repoRoot: `/wt/pivan/${leaf}`,
    displayName: `pivan / ${leaf}`,
    rootKind: "feature-worktree" as const,
    rootKindLabel: "Feature worktree",
    repoName: "pivan",
    worktreeName: leaf,
    branch,
    upstream: null,
    aheadBy: null,
    behindBy: null,
    files: [],
  });
  const statuses = [status("alloc-a", "task/allocation-a"), status("alloc-b", "task/allocation-b")];

  it("forwards the saved qualified base from allocation through acquisition", async () => {
    const metadata = makeKanbanMetadata({
      repositories: [{ ...allocations.repositories[0], baseBranch: "origin/main" }],
    });
    const roots = taskComparisonRoots(metadata, statuses);
    expect(roots).toEqual([
      { root: "/wt/pivan/alloc-a", base: "origin/main", feature: "task/allocation-a" },
    ]);
    vi.mocked(observeGitComparison).mockResolvedValue(observation({ root: roots[0].root }));
    const store = createTestStore();
    store.dispatch(comparisonOpened("qualified"));
    await store.dispatch(
      readTaskComparisons({ contextId: "qualified", roots, refreshTarget: true }),
    );
    expect(observeGitComparison).toHaveBeenCalledWith(roots[0].root, "origin/main", true, "branch");
    expect(observeLocalGitComparison).toHaveBeenCalledWith(roots[0].root, "origin/main");
  });

  it("derives both roots with their own base and reads each root's same-path bytes A→B→A", async () => {
    const roots = taskComparisonRoots(allocations, statuses);
    expect(roots).toEqual([
      { root: "/wt/pivan/alloc-a", base: "main", feature: "task/allocation-a" },
      { root: "/wt/pivan/alloc-b", base: "release", feature: "task/allocation-b" },
    ]);
    expect(
      taskComparisonRoots(
        makeKanbanMetadata({ repositories: [...allocations.repositories].reverse() }),
        [...statuses].reverse(),
      ),
    ).toEqual([...roots].reverse());
    vi.mocked(observeGitComparison).mockImplementation(async (root) =>
      observation({
        root,
        branch: root.endsWith("alloc-a") ? "task/allocation-a" : "task/allocation-b",
      }),
    );
    vi.mocked(readGitComparisonFile).mockImplementation(async (observed, selected) => ({
      original: `${observed.root.split("/").pop()} ${selected.scope} original`,
      modified: `${observed.root.split("/").pop()} ${selected.scope} modified`,
      notice: null,
    }));
    render(
      <Provider stabilityCheck="always" store={createTestStore()}>
        <TaskCockpitGitStateTab
          taskPath="/allocations"
          roots={roots}
          view={{
            status: "clean",
            changedFileCount: 0,
            repos: statuses,
            repoLabels: ["pivan", "pivan"],
          }}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    const group = async (leaf: string) =>
      within(await screen.findByRole("region", { name: `/wt/pivan/${leaf}` }));
    const a = await group("alloc-a");
    const b = await group("alloc-b");
    expect(a.getByRole("button", { name: "Collapse pivan · task/allocation-a" })).toBeTruthy();
    expect(b.getByRole("button", { name: "Collapse pivan · task/allocation-b" })).toBeTruthy();
    expect(a.getByText("task/allocation-a")).toBeTruthy();
    expect(b.getByText("task/allocation-b")).toBeTruthy();
    expect(screen.queryByText(/no unique matching checkout/)).toBeNull();
    const content = () => screen.getByTestId("comparison-content").textContent;
    await waitFor(() =>
      expect(content()).toBe("alloc-a staged original → alloc-a staged modified"),
    );
    fireEvent.click(await a.findByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    await waitFor(() =>
      expect(content()).toBe("alloc-a branch original → alloc-a branch modified"),
    );
    fireEvent.click(b.getByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    await waitFor(() =>
      expect(content()).toBe("alloc-b branch original → alloc-b branch modified"),
    );
    fireEvent.click(b.getByRole("button", { name: "same.txt · Index → Disk" }));
    await waitFor(() =>
      expect(content()).toBe("alloc-b unstaged original → alloc-b unstaged modified"),
    );
    fireEvent.click(a.getByRole("button", { name: "same.txt · Index → Disk" }));
    await waitFor(() =>
      expect(content()).toBe("alloc-a unstaged original → alloc-a unstaged modified"),
    );
    expect(vi.mocked(readGitComparisonFile).mock.calls.map(([o, e]) => [o.root, e.scope])).toEqual([
      ["/wt/pivan/alloc-a", "staged"],
      ["/wt/pivan/alloc-a", "branch"],
      ["/wt/pivan/alloc-b", "branch"],
      ["/wt/pivan/alloc-b", "unstaged"],
      ["/wt/pivan/alloc-a", "unstaged"],
    ]);
    expect(a.getByRole("button", { name: "same.txt · Index → Disk" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(b.getByRole("button", { name: "same.txt · Index → Disk" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("labels a missing same-repository allocation as an incomplete allocation", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
    const view = buildTaskGitStateView(
      makeKanbanMetadata({
        repositories: [...allocations.repositories, allocations.repositories[0]],
      }),
      [statuses[1]],
      false,
    );
    expect("repoLabels" in view && view.repoLabels).toEqual(["pivan", "pivan"]);
    render(
      <Provider stabilityCheck="always" store={createTestStore()}>
        <TaskCockpitGitStateTab
          taskPath="/allocation-missing"
          roots={taskComparisonRoots(allocations, [statuses[1]])}
          view={view}
          onRevealFile={vi.fn()}
        />
      </Provider>,
    );
    expect(
      await screen.findByText(/1 recorded allocation has no unique matching checkout/),
    ).toBeTruthy();
  });

  it("drops only an ambiguous or missing allocation, never pairing it with a sibling", () => {
    const duplicateA = { ...status("alloc-a-copy", "task/allocation-a") };
    expect(taskComparisonRoots(allocations, [...statuses, duplicateA])).toEqual([
      { root: "/wt/pivan/alloc-b", base: "release", feature: "task/allocation-b" },
    ]);
    expect(taskComparisonRoots(allocations, [statuses[1]])).toEqual([
      { root: "/wt/pivan/alloc-b", base: "release", feature: "task/allocation-b" },
    ]);
    const detached = { ...statuses[0], branch: null };
    expect(taskComparisonRoots(allocations, [detached, statuses[1]]).map((r) => r.root)).toEqual([
      "/wt/pivan/alloc-b",
    ]);
  });
});

describe("targeted comparison acquisition", () => {
  it.each(["branch", "unstaged"] as const)(
    "targets two-root hints without reacquiring unaffected %s content",
    async (scope) => {
      vi.mocked(observeGitComparison).mockImplementation(async (root) =>
        observation({ root, metadataPaths: [`${root}/.git/index`] }),
      );
      const store = createTestStore();
      render(
        <Provider stabilityCheck="always" store={store}>
          <TaskCockpitGitStateTab
            taskPath="/targeting"
            roots={[
              { root: "/repo", base: "main" },
              { root: "/second", base: "main" },
            ]}
            view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["one", "two"] }}
            onRevealFile={vi.fn()}
          />
        </Provider>,
      );
      await screen.findAllByRole("heading", { name: "Committed (1)" });
      fireEvent.click(
        screen.getAllByRole("button", {
          name: scope === "branch" ? "same.txt · Merge-base → HEAD" : "same.txt · Index → Disk",
        })[0],
      );
      await waitFor(() =>
        expect(readGitComparisonFile).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.objectContaining({ scope }),
        ),
      );
      await screen.findByTestId("comparison-content");
      vi.useFakeTimers();
      try {
        const baseline = vi.mocked(observeGitComparison).mock.calls.length;
        const reads = vi.mocked(readGitComparisonFile).mock.calls.length;
        act(() => store.dispatch(comparisonInvalidated("/second/other.txt")));
        await act(async () => vi.advanceTimersByTimeAsync(100));
        expect(vi.mocked(observeGitComparison).mock.calls.slice(baseline)).toEqual([
          ["/second", "main", false, "branch"],
        ]);
        expect(readGitComparisonFile).toHaveBeenCalledTimes(reads);
        act(() => store.dispatch(comparisonInvalidated("/repo/other.txt")));
        await act(async () => vi.advanceTimersByTimeAsync(100));
        expect(readGitComparisonFile).toHaveBeenCalledTimes(reads);
        act(() => store.dispatch(comparisonInvalidated("/repo/same.txt")));
        await act(async () => vi.advanceTimersByTimeAsync(100));
        expect(readGitComparisonFile).toHaveBeenCalledTimes(reads + (scope === "branch" ? 0 : 1));
        act(() => store.dispatch(comparisonMetadataChanged("/repo/.git/index")));
        await act(async () => vi.advanceTimersByTimeAsync(100));
        expect(readGitComparisonFile).toHaveBeenCalledTimes(reads + (scope === "branch" ? 0 : 2));
        await act(async () => vi.advanceTimersByTimeAsync(30_000));
        expect(observeGitComparison).toHaveBeenCalledTimes(baseline + 4);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

describe("targeted dependency safety", () => {
  it.each(["head", "target", "branch"] as const)(
    "retires committed content when pinned %s changes",
    async (dependency) => {
      const store = createTestStore();
      vi.mocked(observeGitComparison).mockResolvedValue(observation());
      store.dispatch(comparisonOpened("ctx"));
      const args = {
        contextId: "ctx",
        roots: [{ root: "/repo", base: "main" }],
        refreshTarget: true,
      };
      await store.dispatch(readTaskComparisons(args));
      store.dispatch(
        comparisonFileSelected({ contextId: "ctx", selected: { root: "/repo", entry } }),
      );
      await store.dispatch(readTaskComparisonContent("ctx"));
      const next = observation({
        observedAt: 2,
        ...(dependency === "head"
          ? { head: "d".repeat(40) }
          : dependency === "branch"
            ? { branch: "other" }
            : { target: { ...observation().target!, mergeBase: "e".repeat(40) } }),
      });
      vi.mocked(observeGitComparison).mockResolvedValue(next);
      store.dispatch(comparisonInvalidated("/repo/other.txt"));
      await store.dispatch(readTaskComparisons({ ...args, refreshTarget: false }));
      expect(store.getState().git.comparisonContexts.ctx.contentKey).toBeNull();
      expect(store.getState().git.comparisonContexts.ctx.contentObservation?.observedAt).toBe(1);
      await store.dispatch(readTaskComparisonContent("ctx"));
      expect(readGitComparisonFile).toHaveBeenLastCalledWith(next, entry);
    },
  );

  it("preserves other-root errors and pending during-IO hints while merging a targeted success", async () => {
    const store = createTestStore();
    const args = {
      contextId: "ctx",
      roots: [
        { root: "/repo", base: "main" },
        { root: "/second", base: "main" },
      ],
      refreshTarget: true,
    };
    vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
    store.dispatch(comparisonOpened("ctx"));
    await store.dispatch(readTaskComparisons(args));
    vi.mocked(observeGitComparison).mockRejectedValueOnce(new Error("root offline"));
    store.dispatch(comparisonInvalidated("/repo/other.txt"));
    await store.dispatch(readTaskComparisons({ ...args, refreshTarget: false }));
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
    store.dispatch(comparisonInvalidated("/second/other.txt"));
    const read = store.dispatch(readTaskComparisons({ ...args, refreshTarget: false }));
    store.dispatch(comparisonInvalidated("/repo/same.txt"));
    pending.resolve(observation({ root: "/second", observedAt: 2 }));
    await read;
    const context = store.getState().git.comparisonContexts.ctx;
    expect(context.rootErrors["/repo"]).toContain("root offline");
    expect(context.error).toContain("root offline");
    expect(context.observations.map((o) => [o.root, o.observedAt])).toEqual([
      ["/repo", 1],
      ["/second", 2],
    ]);
    expect(context.dirtyRoots).toEqual({ "/repo": ["same.txt"] });
  });

  it("keeps consequential errors visible throughout routine metadata activity", async () => {
    const { container } = mount();
    await screen.findByRole("heading", { name: "Committed (1)" });
    vi.mocked(observeGitComparison).mockRejectedValueOnce(new Error("root offline"));
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    await screen.findByText(/Last-known \/ incomplete:.*root offline/);
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(3));
    expect(screen.getByLabelText("Git comparison activity").getAttribute("aria-busy")).toBe("true");
    expect(screen.getByText(/Last-known \/ incomplete:.*root offline/)).toBeTruthy();
    expect(screen.queryByText("Refreshing comparison…")).toBeNull();
    expect(container.querySelector(".task-cockpit-comparison-controls [aria-live]")).toBeNull();
    await act(async () => pending.resolve(observation()));
  });
});

describe("comparison context safety", () => {
  it("preserves the first-open invalidation fact baseline and advances only retained return epochs", () => {
    const store = createTestStore();
    store.dispatch(comparisonOpened("ctx"));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(0);
    store.dispatch(comparisonClosed("ctx"));
    store.dispatch(comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(0);
    store.dispatch(comparisonOpened("ctx"));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(1);
    store.dispatch(comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.ctx.invalidationRevision).toBe(2);
  });
  it("bounds recent reviews, promotes return recency, invalidates association replacement and keeps inactive hints quiet", () => {
    const store = createTestStore();
    const open = (id: string, taskPath = id) =>
      store.dispatch(comparisonOpened({ contextId: id, taskPath }));
    open("A");
    store.dispatch(
      comparisonReviewChanged({
        contextId: "A",
        visibleCount: 200,
        collapsedRoots: ["/repo"],
        viewport: { listTop: 93, viewerTop: 140, viewerLeft: 60 },
      }),
    );
    store.dispatch(comparisonFileSelected({ contextId: "A", selected: { root: "/repo", entry } }));
    store.dispatch(comparisonClosed("A"));
    for (const id of ["B", "C", "D"]) {
      open(id);
      store.dispatch(comparisonClosed(id));
    }
    const inactive = store.getState().git.comparisonContexts.A;
    store.dispatch(comparisonInvalidated(null));
    expect(store.getState().git.comparisonContexts.A).toBe(inactive);
    open("A");
    expect(store.getState().git.comparisonContexts.A.review.visibleCount).toBe(200);
    expect(store.getState().git.comparisonContexts.A.selected?.entry).toEqual(entry);
    store.dispatch(comparisonClosed("A"));
    open("E");
    expect(Object.keys(store.getState().git.comparisonContexts)).toEqual(["C", "D", "A", "E"]);
    store.dispatch(comparisonClosed("E"));
    open("A-new-association", "A");
    expect(store.getState().git.comparisonContexts.A).toBeUndefined();
    expect(store.getState().git.comparisonContexts["A-new-association"].selected).toBeNull();
    open("A");
    expect(store.getState().git.comparisonContexts.A.review.viewport.listTop).toBe(0);
    expect(store.getState().git.comparisonContexts.A.review.visibleCount).toBe(100);
  });

  it("invalidates all retained reviews on actual workspace replacement, not same-root summary refresh", () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/first" })));
    store.dispatch(comparisonOpened("A"));
    store.dispatch(comparisonClosed("A"));
    const generation = store.getState().git.workspaceGeneration;
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/first" })));
    expect(store.getState().git.comparisonContexts.A).toBeTruthy();
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/second" })));
    expect(store.getState().git.comparisonContexts).toEqual({});
    expect(store.getState().git.workspaceGeneration).toBe(generation + 1);
    store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/first" })));
    store.dispatch(comparisonOpened("A"));
    expect(store.getState().git.comparisonContexts.A.selected).toBeNull();
    expect(store.getState().git.comparisonContexts.A.observations).toEqual([]);
  });

  it("retires content reads on detach/reopen even when review and selection identity return", async () => {
    const store = createTestStore();
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    store.dispatch(comparisonOpened("ctx"));
    const args = {
      contextId: "ctx",
      roots: [{ root: "/repo", base: "main" }],
      refreshTarget: true,
    };
    await store.dispatch(readTaskComparisons(args));
    store.dispatch(
      comparisonFileSelected({ contextId: "ctx", selected: { root: "/repo", entry } }),
    );
    const pending = deferred<GitComparisonContent>();
    vi.mocked(readGitComparisonFile).mockReturnValueOnce(pending.promise);
    const old = store.dispatch(readTaskComparisonContent("ctx"));
    store.dispatch(comparisonClosed("ctx"));
    store.dispatch(comparisonOpened("ctx"));
    await store.dispatch(readTaskComparisons(args));
    vi.mocked(readGitComparisonFile).mockResolvedValueOnce({
      original: "base",
      modified: "current incarnation",
      notice: null,
    });
    await store.dispatch(readTaskComparisonContent("ctx"));
    pending.resolve({ original: "base", modified: "stale incarnation", notice: null });
    await old;
    expect(store.getState().git.comparisonContexts.ctx.content?.modified).toBe(
      "current incarnation",
    );
  });
  it("stays idle across unrelated workspace/ref/focus publications and admits only bound worktree metadata", async () => {
    const { store } = mount();
    await screen.findByRole("heading", { name: "Committed (1)" });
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
      expect(observeGitComparison).toHaveBeenLastCalledWith("/repo", "main", false, "branch");
      await act(async () => vi.advanceTimersByTimeAsync(30_000));
      expect(observeGitComparison).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("does not postpone acquisition indefinitely under continuous pre-read hints", async () => {
    const { store } = mount();
    await screen.findByRole("heading", { name: "Committed (1)" });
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
    store.dispatch(
      comparisonFileSelected({
        contextId: "ctx",
        selected: { root: "/repo", entry: { ...entry, scope: "staged" } },
      }),
    );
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

describe("initial file default (T1839)", () => {
  const pressed = () =>
    screen
      .queryAllByRole("button", { pressed: true })
      .map((button) => button.getAttribute("aria-label"));
  const props = (active = true, roots = [{ root: "/repo", base: "main" }]) => (
    <Provider stabilityCheck="always" store={defaultStore}>
      <TaskCockpitGitStateTab
        taskPath="/default-task"
        roots={roots}
        view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["o/r"] }}
        onRevealFile={defaultReveal}
        active={active}
      />
    </Provider>
  );
  let defaultStore: ReturnType<typeof createTestStore>;
  const defaultReveal = vi.fn();
  beforeEach(() => {
    defaultStore = createTestStore();
  });

  it("selects and reads the first displayed Committed row of a committed-only list", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation({ localEntries: [] }));
    render(props());
    await screen.findByTestId("comparison-content");
    expect(pressed()).toEqual(["same.txt · Merge-base → HEAD"]);
    expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
    expect(readGitComparisonFile).toHaveBeenLastCalledWith(
      observation({ localEntries: [] }),
      entry,
    );
    expect(screen.queryByText("Pick a changed file")).toBeNull();
    expect(defaultReveal).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button", { pressed: true }));
  });

  it("opens on the selected row and navigates from actual focus to the matching preview", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    vi.mocked(readGitComparisonFile).mockImplementation(async (_comparison, selected) => ({
      original: `before ${selected.scope}`,
      modified: `after ${selected.scope}`,
      notice: null,
    }));
    render(props());
    await waitFor(() => expect(pressed()).toEqual(["same.txt · HEAD → Index"]));
    expect(document.activeElement).toBe(screen.getByRole("button", { pressed: true }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() => expect(pressed()).toEqual(["same.txt · Index → Disk"]));
    await waitFor(() =>
      expect(screen.getByTestId("comparison-content")).toHaveTextContent("after unstaged"),
    );
    expect(defaultReveal).not.toHaveBeenCalled();
  });

  it("refocuses a retained non-first selection on return without stealing focus on refresh", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    vi.mocked(readGitComparisonFile).mockImplementation(async (_comparison, selected) => ({
      original: `before ${selected.scope}`,
      modified: `after ${selected.scope}`,
      notice: null,
    }));
    const view = render(
      <>
        <button type="button">Other tab</button>
        {props()}
      </>,
    );
    await screen.findByRole("button", { name: "same.txt · Index → Disk" });
    fireEvent.click(screen.getByRole("button", { name: "same.txt · Index → Disk" }));
    await waitFor(() => expect(pressed()).toEqual(["same.txt · Index → Disk"]));
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(false)}
      </>,
    );
    screen.getByRole("button", { name: "Other tab" }).focus();
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(true)}
      </>,
    );
    expect(document.activeElement).toBe(screen.getByRole("button", { pressed: true }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() => expect(pressed()).toEqual(["same.txt · Merge-base → HEAD"]));
    await waitFor(() =>
      expect(screen.getByTestId("comparison-content")).toHaveTextContent("after branch"),
    );
    const refresh = screen.getByRole("button", { name: "Refresh Git" });
    refresh.focus();
    const readsBeforeRefresh = vi.mocked(observeGitComparison).mock.calls.length;
    fireEvent.click(refresh);
    await waitFor(() =>
      expect(vi.mocked(observeGitComparison).mock.calls.length).toBeGreaterThan(readsBeforeRefresh),
    );
    expect(document.activeElement).toBe(refresh);
  });

  it("focuses after delayed metadata and navigates from that focus", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
    vi.mocked(readGitComparisonFile).mockImplementation(async (_comparison, selected) => ({
      original: `before ${selected.scope}`,
      modified: `after ${selected.scope}`,
      notice: null,
    }));
    render(props());
    await act(async () => pending.resolve(observation()));
    await waitFor(() => expect(pressed()).toEqual(["same.txt · HEAD → Index"]));
    expect(document.activeElement).toBe(screen.getByRole("button", { pressed: true }));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    await waitFor(() => expect(pressed()).toEqual(["same.txt · Index → Disk"]));
    await waitFor(() =>
      expect(screen.getByTestId("comparison-content")).toHaveTextContent("after unstaged"),
    );
  });

  it("cancels delayed opening focus when the operator moves elsewhere", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
    render(
      <>
        <button type="button">Elsewhere</button>
        {props()}
      </>,
    );
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    await act(async () => pending.resolve(observation()));
    await waitFor(() => expect(pressed()).toEqual(["same.txt · HEAD → Index"]));
    expect(document.activeElement).toBe(elsewhere);
  });

  it("does not steal focus when repository association arrives after interaction", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    const view = render(
      <>
        <button type="button">Elsewhere</button>
        {props(true, [])}
      </>,
    );
    const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
    elsewhere.focus();
    view.rerender(
      <>
        <button type="button">Elsewhere</button>
        {props()}
      </>,
    );
    await waitFor(() => expect(pressed()).toEqual(["same.txt · HEAD → Index"]));
    expect(document.activeElement).toBe(elsewhere);
  });

  it("cancels pending focus when an existing association is replaced", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison)
      .mockReturnValueOnce(pending.promise)
      .mockImplementation(async (root) => observation({ root }));
    const view = render(
      <>
        <button type="button">Elsewhere</button>
        {props(true, [{ root: "/repo", base: "main" }])}
      </>,
    );
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalled());
    view.rerender(
      <>
        <button type="button">Elsewhere</button>
        {props(true, [{ root: "/second", base: "main" }])}
      </>,
    );
    await waitFor(() => expect(pressed()).toEqual(["same.txt · HEAD → Index"]));
    expect(document.activeElement).toBe(document.body);
    await act(async () => pending.resolve(observation()));
    expect(document.activeElement).toBe(document.body);
  });

  it("does not focus a hidden panel when delayed data arrives", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
    const view = render(
      <>
        <button type="button">Other tab</button>
        {props()}
      </>,
    );
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(false)}
      </>,
    );
    const other = screen.getByRole("button", { name: "Other tab" });
    other.focus();
    await act(async () => pending.resolve(observation()));
    expect(document.activeElement).toBe(other);
  });

  it("returns to the selected root and scope when paths repeat", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
    const roots = [
      { root: "/repo", base: "main" },
      { root: "/second", base: "main" },
    ];
    const view = render(
      <>
        <button type="button">Other tab</button>
        {props(true, roots)}
      </>,
    );
    const second = within(await screen.findByRole("region", { name: "/second" }));
    const selected = await second.findByRole("button", { name: "same.txt · Index → Disk" });
    fireEvent.click(selected);
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(false, roots)}
      </>,
    );
    screen.getByRole("button", { name: "Other tab" }).focus();
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(true, roots)}
      </>,
    );
    expect(document.activeElement).toBe(selected);
    expect(selected).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps a collapsed retained selection without focusing another row", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
    const roots = [
      { root: "/repo", base: "main" },
      { root: "/second", base: "main" },
    ];
    const view = render(
      <>
        <button type="button">Other tab</button>
        {props(true, roots)}
      </>,
    );
    const second = within(await screen.findByRole("region", { name: "/second" }));
    fireEvent.click(second.getByRole("button", { name: "same.txt · Index → Disk" }));
    await waitFor(() =>
      expect(
        defaultStore.getState().git.comparisonContexts[
          Object.keys(defaultStore.getState().git.comparisonContexts)[0]
        ].selected?.root,
      ).toBe("/second"),
    );
    fireEvent.click(second.getByRole("button", { name: /Collapse/ }));
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(false, roots)}
      </>,
    );
    const other = screen.getByRole("button", { name: "Other tab" });
    other.focus();
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(true, roots)}
      </>,
    );
    expect(document.activeElement).toBe(other);
    expect(pressed()).toEqual([]);
  });

  it("does not replace or focus an unavailable retained selection", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    const view = render(
      <>
        <button type="button">Other tab</button>
        {props()}
      </>,
    );
    await screen.findByTestId("comparison-content");
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(false)}
      </>,
    );
    const contextId = Object.keys(defaultStore.getState().git.comparisonContexts)[0];
    const missing = { root: "/repo", entry: { ...entry, path: "missing.txt" } };
    act(() => defaultStore.dispatch(comparisonFileSelected({ contextId, selected: missing })));
    const other = screen.getByRole("button", { name: "Other tab" });
    other.focus();
    view.rerender(
      <>
        <button type="button">Other tab</button>
        {props(true)}
      </>,
    );
    expect(document.activeElement).toBe(other);
    expect(pressed()).toEqual([]);
    expect(defaultStore.getState().git.comparisonContexts[contextId].selected).toEqual(missing);
  });

  it("does not repeat opening focus during StrictMode replay or later refresh", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    render(<StrictMode>{props()}</StrictMode>);
    await waitFor(() => expect(pressed()).toEqual(["same.txt · HEAD → Index"]));
    expect(document.activeElement).toBe(screen.getByRole("button", { pressed: true }));
    const refresh = screen.getByRole("button", { name: "Refresh Git" });
    refresh.focus();
    const reads = vi.mocked(observeGitComparison).mock.calls.length;
    fireEvent.click(refresh);
    await waitFor(() =>
      expect(vi.mocked(observeGitComparison).mock.calls.length).toBeGreaterThan(reads),
    );
    expect(document.activeElement).toBe(refresh);
  });

  it("prefers the first Uncommitted row and keeps it when provider results arrive later", async () => {
    const provider = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(provider.promise);
    vi.mocked(observeLocalGitComparison).mockResolvedValue({
      ...observation(),
      target: null,
      branchEntries: [],
      branchError: "Branch validation pending",
    });
    render(props());
    await waitFor(() => expect(pressed()).toEqual(["same.txt · HEAD → Index"]));
    await act(async () => provider.resolve(observation()));
    await screen.findByRole("heading", { name: "Committed (1)" });
    expect(pressed()).toEqual(["same.txt · HEAD → Index"]);
  });

  it("never replaces a manual choice when later facts arrive or the panel refreshes", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    render(props());
    await screen.findByRole("heading", { name: "Committed (1)" });
    fireEvent.click(screen.getByRole("button", { name: "same.txt · Merge-base → HEAD" }));
    await waitFor(() => expect(pressed()).toEqual(["same.txt · Merge-base → HEAD"]));
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(pressed()).toEqual(["same.txt · Merge-base → HEAD"]));
  });

  it("does not select or read while hidden, then defaults once visible", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    const view = render(props(false));
    await waitFor(() => expect(defaultStore.getState().git.comparisonContexts).not.toEqual({}));
    expect(observeGitComparison).not.toHaveBeenCalled();
    expect(readGitComparisonFile).not.toHaveBeenCalled();
    view.rerender(props(true));
    await screen.findByTestId("comparison-content");
    expect(pressed()).toEqual(["same.txt · HEAD → Index"]);
    expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
  });

  it("skips a collapsed first repository", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) =>
      observation({ root, localEntries: [] }),
    );
    const roots = [
      { root: "/repo", base: "main" },
      { root: "/second", base: "main" },
    ];
    render(props(true, roots));
    const contextId = Object.keys(defaultStore.getState().git.comparisonContexts)[0];
    act(() => {
      defaultStore.dispatch(comparisonReviewChanged({ contextId, collapsedRoots: ["/repo"] }));
    });
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    expect(vi.mocked(readGitComparisonFile).mock.calls[0][0].root).toBe("/second");
    expect(pressed()).toEqual(["same.txt · Merge-base → HEAD"]);
  });

  it("leaves an empty comparison on its prompt without reading", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(
      observation({ branchEntries: [], localEntries: [] }),
    );
    render(props());
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalled());
    await screen.findByText("Pick a changed file");
    expect(readGitComparisonFile).not.toHaveBeenCalled();
  });

  it("reducer default never replaces an existing selection, including an unavailable one", () => {
    const store = createTestStore();
    store.dispatch(comparisonOpened({ contextId: "c", taskPath: "/t" }));
    const gone = { root: "/repo", entry: { ...entry, path: "gone.txt" } };
    store.dispatch(comparisonFileSelected({ contextId: "c", selected: gone }));
    const revision = store.getState().git.comparisonContexts.c.selectionRevision;
    store.dispatch(
      comparisonDefaultSelected({ contextId: "c", selected: { root: "/repo", entry } }),
    );
    expect(store.getState().git.comparisonContexts.c.selected).toEqual(gone);
    expect(store.getState().git.comparisonContexts.c.selectionRevision).toBe(revision);
    store.dispatch(comparisonDefaultSelected({ contextId: "missing", selected: gone }));
    expect(store.getState().git.comparisonContexts.missing).toBeUndefined();
  });
});

const counts = (files: number, added: number, removed: number) => ({
  files,
  linesAdded: added,
  linesRemoved: removed,
  charsAdded: added * 100,
  charsRemoved: removed * 100,
});
function liveSize(files = 2) {
  return {
    schemaVersion: 1,
    baseCommit: "c".repeat(40),
    mergeCommit: null,
    rulesSource: "default",
    rulesVersion: "default-1",
    fallback: { used: false, reason: null },
    truncated: false,
    totals: { headline: counts(files, 12, 3), all: counts(files + 1, 14, 3) },
    categories: [
      {
        ...counts(files, 12, 3),
        id: "production",
        label: "Production code",
        headline: true,
        languages: [
          { ...counts(1, 8, 1), language: "Rust" },
          { ...counts(1, 4, 2), language: "TypeScript" },
        ],
      },
      {
        ...counts(1, 2, 0),
        id: "generated",
        label: "Lockfiles / generated",
        headline: false,
        languages: [{ ...counts(1, 2, 0), language: "JSON" }],
      },
    ],
    renameCount: 0,
    binaryFiles: 0,
  };
}

describe("live change-size breakdown in the Git tab", () => {
  async function toggle(summary: HTMLElement) {
    const details = summary.parentElement!;
    await act(async () => {
      const toggled = new Promise<void>((resolve) => {
        details.addEventListener("toggle", () => resolve(), { once: true });
      });
      fireEvent.click(summary);
      await toggled;
    });
  }

  const findSummary = () => screen.findByText(/^Change size/, { selector: "summary" });
  const summaryTotals = "Change size · 2 files · +1.2k / −300 chars · not saved";

  it("measures against the merge-base only on open and shows files and characters without lines", async () => {
    const first = deferred<unknown>();
    vi.mocked(observeChangeSize).mockReturnValueOnce(first.promise);
    mount();
    const summary = await findSummary();
    const details = summary.parentElement!;
    expect(details).not.toHaveAttribute("open");
    expect(summary).toHaveTextContent(/^Change size · not saved$/);
    expect(observeChangeSize).not.toHaveBeenCalled();

    await toggle(summary);
    expect(observeChangeSize).toHaveBeenCalledExactlyOnceWith("/repo", "c".repeat(40));
    expect(summary).toHaveTextContent("measuring…");
    expect(details).toHaveAttribute("aria-busy", "true");
    await act(async () => first.resolve(liveSize()));
    expect(summary).toHaveTextContent(summaryTotals);
    expect(summary).not.toHaveTextContent(/lines/i);
    const table = within(details).getByRole("table", {
      name: "Live change size for Unknown repository",
    });
    expect(
      within(within(table).getAllByRole("row")[0])
        .getAllByRole("columnheader")
        .map((header) => header.textContent),
    ).toEqual(["Category", "Files", "Characters"]);
    for (const label of [/^Production code/, /^Rust/, /^TypeScript/, /^Total/, /^Lockfiles/]) {
      const row = within(table).getByRole("row", { name: label });
      expect(within(row).getAllByRole("cell")).toHaveLength(2);
    }
    expect(within(table).getByRole("row", { name: /Production code/ })).toHaveTextContent(
      "+1.2k / −300 · 100%",
    );
    expect(within(table).getByRole("row", { name: /Rust/ })).toHaveTextContent("+800 / −100 · 60%");
    expect(within(table).getByRole("rowheader", { name: "Total" })).toHaveAttribute(
      "title",
      "Excludes lockfiles and generated files",
    );
    expect(within(table).getByText("Not in total")).toHaveAttribute("colspan", "3");
    expect(within(table).getByRole("rowheader", { name: /Lockfiles \/ generated/ })).toBeVisible();
  });

  it("keeps the last totals when closed and refreshes on reopen only if Git changed", async () => {
    vi.mocked(observeChangeSize)
      .mockResolvedValueOnce(liveSize())
      .mockResolvedValueOnce(liveSize(3));
    const { store } = mount();
    const summary = await findSummary();
    await toggle(summary);
    await toggle(summary);
    expect(summary).toHaveTextContent(summaryTotals);
    expect(summary.parentElement).not.toHaveAttribute("open");
    await toggle(summary);
    expect(observeChangeSize).toHaveBeenCalledTimes(1);
    await toggle(summary);

    const before = vi.mocked(observeGitComparison).mock.calls.length;
    act(() => {
      store.dispatch(comparisonInvalidated("/repo/same.txt"));
    });
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(before + 1));
    expect(observeChangeSize).toHaveBeenCalledTimes(1);
    expect(summary).toHaveTextContent(summaryTotals);
    await toggle(summary);
    expect(observeChangeSize).toHaveBeenCalledTimes(2);
    expect(summary).toHaveTextContent("Change size · 3 files");
  });

  it("does not start duplicate work when a pending measurement is closed and reopened", async () => {
    const first = deferred<unknown>();
    vi.mocked(observeChangeSize).mockReturnValueOnce(first.promise);
    mount();
    const summary = await findSummary();
    await toggle(summary);
    expect(summary).toHaveTextContent("measuring…");
    await toggle(summary);
    expect(summary).toHaveTextContent(/^Change size · not saved$/);
    await toggle(summary);
    expect(observeChangeSize).toHaveBeenCalledTimes(1);
    await toggle(summary);
    await act(async () => first.resolve(liveSize()));
    expect(summary).toHaveTextContent(summaryTotals);
  });

  it("refreshes on a Git change while open and keeps the last result when refresh fails", async () => {
    vi.mocked(observeChangeSize).mockResolvedValueOnce(liveSize());
    const { store } = mount();
    const summary = await findSummary();
    await toggle(summary);
    expect(summary).toHaveTextContent(summaryTotals);
    vi.mocked(observeChangeSize).mockRejectedValueOnce(new Error("git unavailable"));
    await act(async () => {
      store.dispatch(comparisonInvalidated("/repo/same.txt"));
    });
    expect(await screen.findByText("Could not measure: git unavailable")).toBeVisible();
    expect(observeChangeSize).toHaveBeenCalledTimes(2);
    expect(summary).toHaveTextContent(`${summaryTotals} · last result`);
    expect(screen.getByRole("table")).toBeVisible();
  });

  it("says so when the worktree has no changes and rejects an unreadable result", async () => {
    vi.mocked(observeChangeSize).mockResolvedValue({
      ...liveSize(0),
      totals: { headline: counts(0, 0, 0), all: counts(0, 0, 0) },
      categories: [],
    });
    mount();
    const summary = await findSummary();
    await toggle(summary);
    expect(summary).toHaveTextContent("Change size · 0 files");
    expect(screen.getByText("No changes against the base.")).toBeVisible();
    cleanup();
    vi.mocked(observeChangeSize).mockResolvedValue({ nonsense: true });
    mount();
    await toggle(await findSummary());
    expect(
      await screen.findByText(/Could not measure: Unreadable change-size result./),
    ).toBeVisible();
  });

  it("does not refresh an open disclosure while its Git tab is inactive", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    vi.mocked(observeChangeSize).mockResolvedValue(liveSize());
    const store = createTestStore();
    const panel = (visible: boolean) => (
      <Provider store={store}>
        <BadgeLifetimeHarness visible={visible} />
      </Provider>
    );
    const { rerender } = render(panel(true));
    const summary = await findSummary();
    await toggle(summary);
    expect(summary).toHaveTextContent(summaryTotals);
    rerender(panel(false));

    const before = vi.mocked(observeGitComparison).mock.calls.length;
    act(() => {
      store.dispatch(comparisonInvalidated("/repo/same.txt"));
    });
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(before + 1));
    expect(observeChangeSize).toHaveBeenCalledTimes(1);
  });

  it("asks for nothing while there is no comparison merge-base", async () => {
    mount(observation({ target: null, branchError: "Branch validation pending" }));
    await screen.findByLabelText("Task Git State");
    await waitFor(() => expect(vi.mocked(observeGitComparison)).toHaveBeenCalled());
    expect(vi.mocked(observeChangeSize)).not.toHaveBeenCalled();
    expect(screen.queryByText(/Change size/)).toBeNull();
  });
});
