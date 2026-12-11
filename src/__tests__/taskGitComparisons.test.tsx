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
const BRANCH = "same.txt · Merge-base → HEAD";
const STAGED = "same.txt · HEAD → Index";
const UNSTAGED = "same.txt · Index → Disk";
const ROOTS = [{ root: "/repo", base: "main" }];
const TWO_ROOTS = [...ROOTS, { root: "/second", base: "main" }];
type PanelProps = Partial<Parameters<typeof TaskCockpitGitStateTab>[0]> & {
  labels?: string[];
};
function panel(store: ReturnType<typeof createTestStore>, props: PanelProps = {}) {
  const { labels = ["o/r"], ...rest } = props;
  return (
    <Provider stabilityCheck="always" store={store}>
      <TaskCockpitGitStateTab
        taskPath="/task"
        roots={ROOTS}
        view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: labels }}
        onRevealFile={vi.fn()}
        {...rest}
      />
    </Provider>
  );
}
function renderPanel(props: PanelProps = {}, store = createTestStore()) {
  return { ...render(panel(store, props)), store };
}
function mount(value = observation()) {
  vi.mocked(observeGitComparison).mockResolvedValue(value);
  const reveal = vi.fn();
  return { ...renderPanel({ onRevealFile: reveal }), reveal };
}
function readByScope() {
  vi.mocked(readGitComparisonFile).mockImplementation(async (_comparison, selected) => ({
    original: `before ${selected.scope}`,
    modified: `after ${selected.scope}`,
    notice: null,
  }));
}
const busy = () => screen.getByLabelText("Git comparison activity").getAttribute("aria-busy");
const refreshGit = () => fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
const firstContext = (store: ReturnType<typeof createTestStore>) =>
  Object.values(store.getState().git.comparisonContexts)[0];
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
    ...(
      [
        ["working-tree", "Current image — saved working tree"],
        ["index", "Current image — index"],
        ["feature-head", "Current image — feature HEAD"],
        ["head", "Deleted image — HEAD version"],
        ["deleted-index", "Deleted image — index version"],
        ["merge-base", "Deleted image — merge-base version"],
      ] as const
    ).map(([source, label]) => ({ source, label })),
    ...(["unsupported", "too-large", "invalid", "unreadable", "missing"] as const).map(
      (reason) => ({ reason }),
    ),
  ])("renders preview %o once without a diff", async (row) => {
    vi.mocked(readGitComparisonFile).mockResolvedValue({
      original: null,
      modified: null,
      notice: null,
      preview:
        "source" in row
          ? { kind: "image", source: row.source, mime: "image/png", data: "aW1hZ2U=" }
          : { kind: "fallback", reason: row.reason, message: `Preview ${row.reason}` },
    });
    if ("source" in row) {
      mount(observation({ localEntries: [], branchEntries: [{ ...entry, path: "icon.png" }] }));
      const image = await screen.findByRole("img", { name: `icon.png — ${row.label}` });
      expect(image).toHaveAttribute("src", "data:image/png;base64,aW1hZ2U=");
    } else {
      mount();
      expect(await screen.findAllByText(`Preview ${row.reason}`)).toHaveLength(1);
    }
    expect(screen.queryByText("Diff not loaded")).toBeNull();
    expect(screen.queryByTestId("comparison-content")).toBeNull();
  });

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
    renderPanel({
      taskPath: "/labels",
      roots: roots.map((root) => ({ root, base: "main" })),
      view: {
        status: "clean",
        changedFileCount: 0,
        repos: [status(roots[1], "Beta"), status(roots[0], "Alpha"), status(roots[2], "  ")],
        repoLabels: ["Alpha", "Beta", "unknown"],
      },
    });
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
  it("moves selection and focus by scope with arrows, ignoring Reveal and collapsed repositories", async () => {
    readByScope();
    const { reveal } = mount();
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^same\.txt ·/ })).toHaveLength(3),
    );
    const rows = screen.getAllByRole("button", { name: /^same\.txt ·/ });
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([STAGED, UNSTAGED, BRANCH]);
    fireEvent.keyDown(screen.getAllByRole("button", { name: /^Reveal same\.txt/ })[0], {
      key: "ArrowDown",
    });
    expect(rows[1]).not.toHaveAttribute("aria-pressed", "true");
    screen.getByRole("button", { name: "Refresh Git" }).focus();
    fireEvent.click(rows[0].querySelector(".diff-file-filename")!);
    for (const [key, index, scope] of [
      [null, 0, "staged"],
      ["ArrowDown", 1, "unstaged"],
      ["ArrowDown", 2, "branch"],
      ["ArrowDown", 2, "branch"],
      ["ArrowUp", 1, "unstaged"],
    ] as const) {
      if (key) fireEvent.keyDown(document.activeElement!, { key, repeat: index === 2 });
      await waitFor(() =>
        expect(screen.getByTestId("comparison-content")).toHaveTextContent(`after ${scope}`),
      );
      expect(document.activeElement).toBe(rows[index]);
      expect(rows.map((row) => row.getAttribute("aria-pressed"))).toEqual(
        [0, 1, 2].map((i) => String(i === index)),
      );
    }
    expect(reveal).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector<HTMLElement>(".diff-repo-toggle")!);
    expect(screen.queryAllByRole("button", { name: /^same\.txt ·/ })).toHaveLength(0);
  });

  it("keeps the rail badge and metadata live while hidden and reads content only when visible", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(
      observation({ target: null, branchEntries: [], branchError: "Provider unavailable" }),
    );
    const store = createTestStore();
    const harness = (visible: boolean) => (
      <Provider stabilityCheck="always" store={store}>
        <BadgeLifetimeHarness visible={visible} />
      </Provider>
    );
    const { rerender } = render(harness(false));
    const git = await screen.findByRole("button", { name: "Git 1+" });
    expect(git.textContent).toBe("🌿Git1+");
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    act(() => store.dispatch(comparisonInvalidated("/repo/same.txt")));
    await screen.findByRole("button", { name: "Git 2" });
    expect(readGitComparisonFile).not.toHaveBeenCalled();
    rerender(harness(true));
    fireEvent.click(await screen.findByRole("button", { name: BRANCH }));
    await screen.findByTestId("comparison-content");
    rerender(harness(false));
    await waitFor(() => {
      const current = firstContext(store);
      expect(current.requestId || current.targetRequestId || current.contentRequestId).toBeFalsy();
    });
    const reads = vi.mocked(readGitComparisonFile).mock.calls.length;
    const scans = vi.mocked(observeGitComparison).mock.calls.length;
    act(() => store.dispatch(comparisonInvalidated("/repo/same.txt")));
    await waitFor(() =>
      expect(vi.mocked(observeGitComparison).mock.calls.length).toBeGreaterThan(scans),
    );
    expect(readGitComparisonFile).toHaveBeenCalledTimes(reads);
    rerender(harness(true));
    await waitFor(() =>
      expect(vi.mocked(readGitComparisonFile).mock.calls.length).toBeGreaterThan(reads),
    );
    vi.mocked(observeGitComparison).mockRejectedValueOnce(new Error("offline"));
    refreshGit();
    await screen.findByText(/Last-known \/ incomplete:.*offline/);
    expect(await screen.findByRole("button", { name: "Git 2+" })).toBe(git);
    expect(git.textContent).toBe("🌿Git2+");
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
    fireEvent.click(await screen.findByRole("button", { name: UNSTAGED }));
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("heading", { name: "Committed (Checking)" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Committed (0)" })).toBeNull();
    expect(firstContext(store).targetRequestId).toBeTruthy();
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
    expect(await screen.findByTestId("comparison-content")).toHaveTextContent(
      "current local bytes",
    );
    expect(firstContext(store).contentObservation?.observedAt).toBe(1);
    expect(busy()).toBe("false");
  });

  it("publishes current local bytes before a delayed provider and rejects a detached late target", async () => {
    const branch = deferred<GitComparison>();
    const { store, unmount } = mount();
    vi.mocked(observeGitComparison).mockReturnValue(branch.promise);
    vi.mocked(observeLocalGitComparison).mockResolvedValue(
      observation({ target: null, branchEntries: [], branchError: "Branch validation pending" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: UNSTAGED }));
    expect(await screen.findByTestId("comparison-content")).toHaveTextContent("feature");
    unmount();
    await act(async () => branch.resolve(observation()));
    expect(firstContext(store).targetRequestId).toBeNull();
    expect(firstContext(store).observations[0].target).toBeNull();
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
    fireEvent.click(screen.getByRole("button", { name: BRANCH }));
    await waitFor(() =>
      expect(readGitComparisonFile).toHaveBeenLastCalledWith(observation(), entry),
    );
    expect(store.getState().git.selectedDiffPath).toBeNull();
    expect(screen.getByTestId("comparison-content")).toBeTruthy();
    const stagedRow = screen.getByRole("button", { name: STAGED });
    expect(stagedRow.textContent).toContain("M · Staged");
    expect(stagedRow.textContent).not.toContain("HEAD → Index");
    fireEvent.click(screen.getByRole("button", { name: UNSTAGED }));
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
  it("keeps a manual review mounted through pending and category-changing refreshes", async () => {
    mount();
    fireEvent.click(await screen.findByRole("button", { name: BRANCH }));
    const viewer = await screen.findByTestId("comparison-content");
    const selected = () =>
      expect(screen.getByRole("button", { name: BRANCH })).toHaveAttribute("aria-pressed", "true");
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
    refreshGit();
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(2));
    selected();
    expect(screen.getByTestId("comparison-content")).toBe(viewer);
    expect(screen.queryByText("Pick a changed file")).toBeNull();
    await act(async () => pending.resolve(observation({ observedAt: 2 })));
    expect(await screen.findByTestId("comparison-content")).toBe(viewer);
    for (const [localEntries, uncommitted] of [
      [[], false],
      [observation().localEntries, true],
    ] as const) {
      vi.mocked(observeGitComparison).mockResolvedValue(
        observation({ localEntries: [...localEntries] }),
      );
      refreshGit();
      await waitFor(() =>
        expect(Boolean(screen.queryByRole("region", { name: "Uncommitted" }))).toBe(uncommitted),
      );
      selected();
      expect(screen.getByTestId("comparison-content")).toBeInTheDocument();
    }
  });

  it("labels partial repository association and its incomplete counts", async () => {
    vi.mocked(observeGitComparison).mockResolvedValue(observation());
    renderPanel({ taskPath: "/partial-task", labels: ["o/r", "missing"] });
    await screen.findByRole("heading", { name: "Committed (1)" });
    expect(screen.getByText(/1 recorded repository has no unique matching checkout/)).toBeTruthy();
  });

  it("keeps observed empty groups repository-scoped without redundant empty chrome", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) =>
      observation({ root, localEntries: root === "/repo" ? [] : [{ ...entry, scope: "staged" }] }),
    );
    renderPanel({
      taskPath: "/multi",
      roots: [
        { root: "/repo", base: "main" },
        { root: "/second", base: "release" },
      ],
      labels: ["one", "two"],
    });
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

  it("never presents unknown or unavailable comparisons as empty and keeps Uncommitted usable", async () => {
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
    renderPanel();
    expect(screen.queryByText("Reading comparison…")).toBeNull();
    expect(busy()).toBe("true");
    expect(screen.queryByText("Pick a changed file")).toBeNull();
    await act(async () =>
      pending.resolve(
        observation({ target: null, branchError: "Provider unavailable", branchEntries: [] }),
      ),
    );
    await screen.findByText("Branch comparison unavailable");
    expect(screen.getByText("Provider unavailable")).toBeTruthy();
    for (const text of ["0 files", "No changed files.", "No new files."])
      expect(screen.queryByText(text)).toBeNull();
    expect(screen.queryByRole("heading", { name: "Committed (0)" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Uncommitted (1)" })).toBeTruthy();
    expect(screen.getByRole("button", { name: STAGED })).toBeTruthy();
  });
  it.each<
    [
      string,
      Partial<GitComparison>,
      { headings: string[]; buttons: (string | RegExp)[]; text: RegExp[] },
      string[],
    ]
  >([
    [
      "an empty unconfirmed Committed beside local rows",
      {
        branchEntries: [],
        target: {
          ...observation().target!,
          source: "Recorded base · unpublished branch",
          confirmed: false,
        },
      },
      { headings: ["Uncommitted (1)"], buttons: [STAGED], text: [] },
      ["Committed"],
    ],
    [
      "both empty and complete",
      { localEntries: [], branchEntries: [] },
      { headings: [], buttons: [/Collapse Unknown repository · feature/], text: [] },
      ["Committed", "Uncommitted"],
    ],
    [
      "incomplete and unconfirmed empties",
      {
        branchEntries: [],
        localEntries: [],
        localLimited: true,
        target: { ...observation().target!, confirmed: false },
      },
      {
        headings: ["Uncommitted (0+) · incomplete", "Committed (0)"],
        buttons: [],
        text: [/Last-known \/ unconfirmed/],
      },
      [],
    ],
  ])("shows only proven categories for %s", async (_name, overrides, present, absent) => {
    mount(observation(overrides));
    await waitFor(() => expect(busy()).toBe("false"));
    for (const name of present.headings) expect(screen.getByRole("heading", { name })).toBeTruthy();
    for (const name of present.buttons) expect(screen.getByRole("button", { name })).toBeTruthy();
    for (const text of present.text) expect(screen.getByText(text)).toBeTruthy();
    for (const name of absent) expect(screen.queryByRole("region", { name })).toBeNull();
    for (const text of [/Recorded base · unpublished branch/, "No committed changes yet"])
      expect(screen.queryByText(text)).toBeNull();
    expect(screen.queryByRole("button", { name: "View Uncommitted changes" })).toBeNull();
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

  it("windows sorted rows by 100 and labels incomplete and last-known facts", async () => {
    const paths = Array.from({ length: 120 }, (_, i) => `z${String(119 - i).padStart(3, "0")}.ts`);
    mount(
      observation({
        target: { ...observation().target!, confirmed: false },
        branchLimited: true,
        branchEntries: Array.from({ length: 200 }, (_, i) => ({ ...entry, path: `file-${i}` })),
        localEntries: [...paths, "aaa.ts"].map((path) => ({
          ...entry,
          path,
          scope: "unstaged" as const,
        })),
      }),
    );
    await screen.findByRole("heading", { name: "Committed (200+) · incomplete" });
    expect(screen.getByText(/Last-known \/ unconfirmed/)).toBeTruthy();
    await screen.findByRole("button", { name: /^aaa\.ts ·/ });
    const count = (scope: RegExp) => screen.queryAllByRole("button", { name: scope }).length;
    expect([count(/· Index → Disk$/), count(/Merge-base → HEAD$/)]).toEqual([100, 100]);
    expect(screen.queryByRole("button", { name: /^z119\.ts ·/ })).toBeNull();
    for (const button of screen.getAllByRole("button", { name: "Show more files" }))
      fireEvent.click(button);
    expect(screen.getByRole("button", { name: /^z119\.ts ·/ })).toBeTruthy();
    expect(count(/Merge-base → HEAD$/)).toBe(200);
  });

  it("rejects same-path mode switches and ABA selection completions while bounding selected reads", async () => {
    const first = deferred<GitComparisonContent>();
    vi.mocked(readGitComparisonFile).mockReturnValueOnce(first.promise);
    mount();
    fireEvent.click(await screen.findByRole("button", { name: BRANCH }));
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: STAGED }));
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
    renderPanel({
      taskPath: "/allocations",
      roots,
      view: {
        status: "clean",
        changedFileCount: 0,
        repos: statuses,
        repoLabels: ["pivan", "pivan"],
      },
    });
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
    fireEvent.click(await a.findByRole("button", { name: BRANCH }));
    await waitFor(() =>
      expect(content()).toBe("alloc-a branch original → alloc-a branch modified"),
    );
    fireEvent.click(b.getByRole("button", { name: BRANCH }));
    await waitFor(() =>
      expect(content()).toBe("alloc-b branch original → alloc-b branch modified"),
    );
    fireEvent.click(b.getByRole("button", { name: UNSTAGED }));
    await waitFor(() =>
      expect(content()).toBe("alloc-b unstaged original → alloc-b unstaged modified"),
    );
    fireEvent.click(a.getByRole("button", { name: UNSTAGED }));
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
    expect(a.getByRole("button", { name: UNSTAGED })).toHaveAttribute("aria-pressed", "true");
    expect(b.getByRole("button", { name: UNSTAGED })).toHaveAttribute("aria-pressed", "false");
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
    renderPanel({
      taskPath: "/allocation-missing",
      roots: taskComparisonRoots(allocations, [statuses[1]]),
      view,
    });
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
      renderPanel({ taskPath: "/targeting", roots: TWO_ROOTS, labels: ["one", "two"] }, store);
      await screen.findAllByRole("heading", { name: "Committed (1)" });
      fireEvent.click(
        screen.getAllByRole("button", {
          name: scope === "branch" ? BRANCH : UNSTAGED,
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
    refreshGit();
    await screen.findByText(/Last-known \/ incomplete:.*root offline/);
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
    refreshGit();
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(3));
    expect(busy()).toBe("true");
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
  const props = (active = true, roots = ROOTS) =>
    panel(defaultStore, { taskPath: "/default-task", roots, active, onRevealFile: defaultReveal });
  const withOther = (label: string, active = true, roots = ROOTS) => (
    <>
      <button type="button">{label}</button>
      {props(active, roots)}
    </>
  );
  let defaultStore: ReturnType<typeof createTestStore>;
  const defaultReveal = vi.fn();
  beforeEach(() => {
    defaultStore = createTestStore();
  });

  it.each([
    "committed-only",
    "immediate",
    "delayed",
    "StrictMode",
    "hidden first",
    "provider late",
  ])("defaults once to the first displayed row and focuses it (%s)", async (mode) => {
    const late = deferred<GitComparison>();
    const value = observation(mode === "committed-only" ? { localEntries: [] } : {});
    if (mode === "delayed" || mode === "provider late")
      vi.mocked(observeGitComparison).mockReturnValue(late.promise);
    else vi.mocked(observeGitComparison).mockResolvedValue(value);
    if (mode === "provider late")
      vi.mocked(observeLocalGitComparison).mockResolvedValue({
        ...value,
        target: null,
        branchEntries: [],
        branchError: "Branch validation pending",
      });
    readByScope();
    const view = render(
      mode === "StrictMode" ? <StrictMode>{props()}</StrictMode> : props(mode !== "hidden first"),
    );
    if (mode === "hidden first") {
      await waitFor(() => expect(defaultStore.getState().git.comparisonContexts).not.toEqual({}));
      expect(observeGitComparison).not.toHaveBeenCalled();
      view.rerender(props(true));
    }
    if (mode === "delayed") await act(async () => late.resolve(value));
    const first = mode === "committed-only" ? BRANCH : STAGED;
    await waitFor(() => expect(pressed()).toEqual([first]));
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    expect(vi.mocked(readGitComparisonFile).mock.calls[0][1]).toEqual(
      mode === "committed-only" ? entry : { ...entry, scope: "staged" },
    );
    expect(screen.queryByText("Pick a changed file")).toBeNull();
    if (mode !== "hidden first")
      expect(document.activeElement).toBe(screen.getByRole("button", { pressed: true }));
    if (mode === "provider late") {
      await act(async () => late.resolve(observation()));
      await screen.findByRole("heading", { name: "Committed (1)" });
      expect(pressed()).toEqual([STAGED]);
    }
    if (mode === "immediate" || mode === "delayed") {
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      await waitFor(() => expect(pressed()).toEqual([UNSTAGED]));
      await waitFor(() =>
        expect(screen.getByTestId("comparison-content")).toHaveTextContent("after unstaged"),
      );
    }
    if (mode === "StrictMode") {
      const refresh = screen.getByRole("button", { name: "Refresh Git" });
      refresh.focus();
      const reads = vi.mocked(observeGitComparison).mock.calls.length;
      fireEvent.click(refresh);
      await waitFor(() =>
        expect(vi.mocked(observeGitComparison).mock.calls.length).toBeGreaterThan(reads),
      );
      expect(document.activeElement).toBe(refresh);
    }
    expect(defaultReveal).not.toHaveBeenCalled();
  });

  it.each(["non-first", "repeated path", "collapsed", "unavailable"])(
    "restores a retained %s selection on return only when it is visible",
    async (kind) => {
      const roots = kind === "repeated path" || kind === "collapsed" ? TWO_ROOTS : ROOTS;
      vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
      readByScope();
      const view = render(withOther("Other tab", true, roots));
      const scope = within(await screen.findByRole("region", { name: roots.at(-1)!.root }));
      const selected = await scope.findByRole("button", { name: UNSTAGED });
      const contextId = () => Object.keys(defaultStore.getState().git.comparisonContexts)[0];
      const missing = { root: "/repo", entry: { ...entry, path: "missing.txt" } };
      if (kind !== "unavailable") fireEvent.click(selected);
      else await screen.findByTestId("comparison-content");
      if (kind === "collapsed") {
        await waitFor(() =>
          expect(defaultStore.getState().git.comparisonContexts[contextId()].selected?.root).toBe(
            "/second",
          ),
        );
        fireEvent.click(scope.getByRole("button", { name: /Collapse/ }));
      }
      view.rerender(withOther("Other tab", false, roots));
      if (kind === "unavailable")
        act(() =>
          defaultStore.dispatch(
            comparisonFileSelected({ contextId: contextId(), selected: missing }),
          ),
        );
      const other = screen.getByRole("button", { name: "Other tab" });
      other.focus();
      view.rerender(withOther("Other tab", true, roots));
      if (kind === "collapsed" || kind === "unavailable") {
        expect(document.activeElement).toBe(other);
        expect(pressed()).toEqual([]);
        if (kind === "unavailable")
          expect(defaultStore.getState().git.comparisonContexts[contextId()].selected).toEqual(
            missing,
          );
        return;
      }
      expect(document.activeElement).toBe(selected);
      expect(selected).toHaveAttribute("aria-pressed", "true");
      if (kind !== "non-first") return;
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      await waitFor(() => expect(pressed()).toEqual([BRANCH]));
      await waitFor(() =>
        expect(screen.getByTestId("comparison-content")).toHaveTextContent("after branch"),
      );
      const refresh = screen.getByRole("button", { name: "Refresh Git" });
      refresh.focus();
      const reads = vi.mocked(observeGitComparison).mock.calls.length;
      fireEvent.click(refresh);
      await waitFor(() =>
        expect(vi.mocked(observeGitComparison).mock.calls.length).toBeGreaterThan(reads),
      );
      expect(document.activeElement).toBe(refresh);
    },
  );

  it.each(["moved elsewhere", "late association", "replaced association", "hidden panel"])(
    "does not take focus from the operator after %s",
    async (kind) => {
      const pending = deferred<GitComparison>();
      const target = kind === "replaced association" ? document.body : null;
      if (kind === "late association")
        vi.mocked(observeGitComparison).mockResolvedValue(observation());
      else if (kind === "replaced association")
        vi.mocked(observeGitComparison)
          .mockReturnValueOnce(pending.promise)
          .mockImplementation(async (root) => observation({ root }));
      else vi.mocked(observeGitComparison).mockReturnValue(pending.promise);
      const view = render(withOther("Elsewhere", true, kind === "late association" ? [] : ROOTS));
      const elsewhere = screen.getByRole("button", { name: "Elsewhere" });
      if (kind === "hidden panel") view.rerender(withOther("Elsewhere", false));
      if (kind === "replaced association") {
        await waitFor(() => expect(observeGitComparison).toHaveBeenCalled());
        view.rerender(withOther("Elsewhere", true, [{ root: "/second", base: "main" }]));
      } else elsewhere.focus();
      if (kind === "late association") view.rerender(withOther("Elsewhere"));
      if (kind !== "late association" && kind !== "replaced association")
        await act(async () => pending.resolve(observation()));
      if (kind !== "hidden panel") await waitFor(() => expect(pressed()).toEqual([STAGED]));
      expect(document.activeElement).toBe(target ?? elsewhere);
      if (kind === "replaced association") {
        await act(async () => pending.resolve(observation()));
        expect(document.activeElement).toBe(document.body);
      }
    },
  );

  it("skips a collapsed first repository and leaves an empty comparison on its prompt", async () => {
    vi.mocked(observeGitComparison).mockImplementation(async (root) =>
      observation({ root, localEntries: [] }),
    );
    const view = render(props(true, TWO_ROOTS));
    const contextId = Object.keys(defaultStore.getState().git.comparisonContexts)[0];
    act(() => {
      defaultStore.dispatch(comparisonReviewChanged({ contextId, collapsedRoots: ["/repo"] }));
    });
    await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(1));
    expect(vi.mocked(readGitComparisonFile).mock.calls[0][0].root).toBe("/second");
    expect(pressed()).toEqual([BRANCH]);
    view.unmount();
    vi.mocked(readGitComparisonFile).mockClear();
    defaultStore = createTestStore();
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
    for (const [label, delta] of [
      [/^Production code/, "+1.2k / −300"],
      [/^Rust/, "+800 / −100"],
      [/^TypeScript/, "+400 / −200"],
      [/^Total/, "+1.2k / −300"],
      [/^Lockfiles/, "+200 / −0"],
    ] as const) {
      const row = within(table).getByRole("row", { name: label });
      expect(within(row).getAllByRole("cell")).toHaveLength(2);
      expect(within(row).getByRole("cell", { name: delta })).toBeVisible();
    }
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
