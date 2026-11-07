import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import * as diffRows from "../shared/rendering/diffRows";
import { createTestStore } from "./factories";
import { TaskCockpitGitStateTab } from "../features/cockpit/ui/TaskCockpitGitStateTab";
import { observeGitComparison, readGitComparisonFile } from "../services/git";
import { allReposGitStatusRefreshed, comparisonInvalidated } from "../features/git/state/gitSlice";
import { isGitSurfaceLive } from "../features/workspace/domain/fileWatcherRoutes";
import type { GitComparison, GitComparisonContent, GitComparisonEntry } from "../shared/git";

vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  observeGitComparison: vi.fn(),
  readGitComparisonFile: vi.fn(),
}));
const a: GitComparisonEntry = { path: "src/a.ts", oldPath: null, scope: "branch", status: "M" };
const b: GitComparisonEntry = { ...a, path: "src/b.ts" };
const content = { original: "const before = 1;\n", modified: "const after = 2;\n", notice: null };
function observation(overrides: Partial<GitComparison> = {}): GitComparison {
  return {
    root: "/repo",
    branch: "feature",
    head: "a".repeat(40),
    target: {
      repository: "o/r",
      reference: "refs/remotes/origin/main",
      source: "PR #1",
      confirmed: true,
      sha: "b".repeat(40),
      mergeBase: "c".repeat(40),
    },
    metadataPaths: [
      "/primary/.git/worktrees/feature/index",
      "/primary/.git/worktrees/feature/HEAD",
      "/primary/.git/refs/heads/feature",
      "/primary/.git/refs/remotes/origin/main",
    ],
    branchError: null,
    branchEntries: [a, b],
    localEntries: [{ ...a, scope: "unstaged" }],
    branchLimited: false,
    localLimited: false,
    observedAt: 1,
    ...overrides,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function mount(roots = [{ root: "/repo", base: "main" }]) {
  const store = createTestStore();
  const reveal = vi.fn();
  const props = {
    taskPath: "/task",
    roots,
    view: {
      status: "clean" as const,
      changedFileCount: 0 as const,
      repos: [] as [],
      repoLabels: roots.map((r) => r.root),
    },
    onRevealFile: reveal,
  };
  const element = (active = true, nextRoots = roots) => (
    <Provider store={store}>
      <TaskCockpitGitStateTab {...props} roots={nextRoots} active={active} />
    </Provider>
  );
  const result = render(element());
  return { ...result, store, reveal, element };
}
const choose = (path = a.path, scope = "Merge-base → HEAD") =>
  fireEvent.click(screen.getByRole("button", { name: `${path} · ${scope}` }));
const viewer = () => screen.getByTestId("cockpit-git-read-only-diff-viewer");
async function selectA() {
  await screen.findByRole("button", { name: `${a.path} · Merge-base → HEAD` });
  choose();
  return screen.findByTestId("cockpit-git-read-only-diff-viewer");
}
async function refresh() {
  const calls = vi.mocked(observeGitComparison).mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
  await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(calls + 1));
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
  vi.mocked(readGitComparisonFile).mockResolvedValue(content);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("restores task A after a real unmount and task B without blanking accepted content during return", async () => {
  const { store, unmount, element, container } = mount();
  const initial = await selectA();
  initial.scrollTop = 150;
  initial.scrollLeft = 80;
  container.querySelector<HTMLElement>(".task-cockpit-git-repos")!.scrollTop = 95;
  unmount();
  expect(Object.values(store.getState().git.comparisonContexts)[0].review.viewport).toEqual({
    listTop: 95,
    viewerTop: 150,
    viewerLeft: 80,
  });
  const other = render(
    <Provider store={store}>
      <TaskCockpitGitStateTab
        taskPath="/other"
        roots={[]}
        view={{ status: "no-task-repos", repos: [], changedFileCount: 0 }}
        onRevealFile={vi.fn()}
      />
    </Provider>,
  );
  expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  other.unmount();
  const pending = deferred<GitComparison>();
  vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
  render(element());
  expect(viewer().textContent).toContain("after");
  expect(screen.queryByText("Pick a changed file")).toBeNull();
  await waitFor(() =>
    expect([
      viewer().scrollTop,
      viewer().scrollLeft,
      document.querySelector<HTMLElement>(".task-cockpit-git-repos")!.scrollTop,
    ]).toEqual([150, 80, 95]),
  );
  await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(2));
  await act(async () => pending.reject(new Error("return root offline")));
  await screen.findByText(/Last-known \/ incomplete:.*return root offline/);
  expect(viewer().textContent).toContain("after");
});

it("retains the real unified highlighted viewer, navigation and scroll across pending/reordered/status-only replacements", async () => {
  const computations = vi.spyOn(diffRows, "buildDiffRows");
  const { container, reveal } = mount();
  const initial = await selectA();
  const initialComputations = computations.mock.calls.length;
  expect(initialComputations).toBeGreaterThan(0);
  expect(initial.className).toContain("--unified");
  expect(initial.className).toContain("--syntax-highlighted");
  const list = container.querySelector<HTMLElement>(".task-cockpit-git-repos")!;
  initial.scrollTop = 150;
  initial.scrollLeft = 80;
  list.scrollTop = 95;
  const pending = deferred<GitComparison>();
  vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
  await refresh();
  expect(viewer()).toBe(initial);
  expect(screen.queryByText("Pick a changed file")).toBeNull();
  fireEvent.click(screen.getAllByRole("button", { name: `Reveal ${a.path} in Files` })[0]);
  expect(reveal).toHaveBeenCalledWith({
    path: "/repo/src/a.ts",
    repoRelativePath: "src/a.ts",
    status: "",
  });
  await act(async () =>
    pending.resolve(observation({ branchEntries: [b, { ...a, status: "A" }], observedAt: 2 })),
  );
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
  expect(viewer()).toBe(initial);
  expect([initial.scrollTop, initial.scrollLeft, list.scrollTop]).toEqual([150, 80, 95]);
  expect(computations).toHaveBeenCalledTimes(initialComputations);
  expect(
    screen
      .getByRole("button", { name: `${a.path} · Merge-base → HEAD` })
      .getAttribute("aria-pressed"),
  ).toBe("true");
});

it("keeps accepted bytes and old provenance on content-only failure after new metadata, then retries without reselection", async () => {
  mount();
  const initial = await selectA();
  vi.mocked(observeGitComparison).mockResolvedValueOnce(
    observation({ head: "d".repeat(40), observedAt: 2 }),
  );
  vi.mocked(readGitComparisonFile).mockRejectedValueOnce(new Error("content read unavailable"));
  await refresh();
  await screen.findByText(/content read unavailable/);
  expect(viewer()).toBe(initial);
  expect(viewer().textContent).toContain("after");
  expect(screen.getByText(/Read at HEAD aaaaaaaa/)).toBeTruthy();
  expect(screen.queryByText(/Read at HEAD dddddddd/)).toBeNull();
  vi.mocked(observeGitComparison).mockResolvedValue(
    observation({ head: "d".repeat(40), observedAt: 3 }),
  );
  await refresh();
  await screen.findByText(/Read at HEAD dddddddd/);
  expect(screen.queryByText(/content read unavailable/)).toBeNull();
  expect(viewer()).toBe(initial);
});

it("retains same-head accepted branch review with old provenance through target failure while local facts stay independent", async () => {
  mount();
  const initial = await selectA();
  vi.mocked(observeGitComparison).mockResolvedValueOnce(
    observation({
      target: null,
      branchError: "Provider unavailable",
      branchEntries: [],
      observedAt: 2000,
      localEntries: [{ ...b, scope: "unstaged" }],
    }),
  );
  await refresh();
  await screen.findByText("Comparison incomplete");
  expect(screen.getByText("Last-known comparison")).toBeTruthy();
  expect(viewer()).toBe(initial);
  expect(screen.getByText(/Read at HEAD aaaaaaaa/).textContent).toContain(
    "1970-01-01T00:00:00.001Z",
  );
  expect(screen.getByText(/Local ref observed/).textContent).toContain("1970-01-01T00:00:00.001Z");
  expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("heading", { name: "Committed (2) · Last-known" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Uncommitted (1)" })).toBeTruthy();
  expect(screen.getByRole("button", { name: `${b.path} · Index → Disk` })).toBeTruthy();
  choose(b.path, "Index → Disk");
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
});

it("does not borrow old branch authority after head replacement with target failure", async () => {
  mount();
  await selectA();
  vi.mocked(observeGitComparison).mockResolvedValueOnce(
    observation({
      head: "d".repeat(40),
      target: null,
      branchError: "Provider unavailable",
      branchEntries: [],
    }),
  );
  await refresh();
  await screen.findByText("Branch comparison unavailable");
  expect(screen.queryByRole("button", { name: `${a.path} · Merge-base → HEAD` })).toBeNull();
  expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
});

it("retains only a failed root while accepting the other root and recovering metadata errors", async () => {
  mount([
    { root: "/repo", base: "main" },
    { root: "/second", base: "main" },
  ]);
  expect(await screen.findAllByRole("heading", { name: "Committed (2)" })).toHaveLength(2);
  const buttons = screen.getAllByRole("button", { name: `${a.path} · Merge-base → HEAD` });
  fireEvent.click(buttons[0]);
  const initial = await screen.findByTestId("cockpit-git-read-only-diff-viewer");
  vi.mocked(observeGitComparison).mockImplementation(async (root) => {
    if (root === "/repo") throw new Error("root offline");
    return observation({ root, branchEntries: [{ ...b, path: "updated.ts" }] });
  });
  fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
  await screen.findByRole("button", { name: "updated.ts · Merge-base → HEAD" });
  expect(viewer()).toBe(initial);
  expect(screen.getByRole("button", { name: `${a.path} · Merge-base → HEAD` })).toBeTruthy();
  expect(screen.getAllByText(/root offline/).length).toBeGreaterThan(0);
  expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
  vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
  fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
  expect(screen.queryByText(/root offline/)).toBeNull();
});

it("keeps navigation live during refresh and lets a new selection win over late old content", async () => {
  mount();
  await selectA();
  const oldContent = deferred<GitComparisonContent>();
  vi.mocked(readGitComparisonFile).mockReturnValueOnce(oldContent.promise);
  await refresh();
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
  const metadata = deferred<GitComparison>();
  vi.mocked(observeGitComparison).mockReturnValueOnce(metadata.promise);
  fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
  expect(observeGitComparison).toHaveBeenCalledTimes(2);
  choose(b.path);
  expect(screen.queryByText(/const after/)).toBeNull();
  vi.mocked(readGitComparisonFile).mockResolvedValue({
    original: "B before",
    modified: "B newest",
    notice: null,
  });
  await act(async () =>
    oldContent.resolve({ original: "wrong A", modified: "stale A", notice: null }),
  );
  expect(screen.queryByText("stale A")).toBeNull();
  await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(3));
  await act(async () => metadata.resolve(observation()));
  await waitFor(() => expect(viewer().textContent).toContain("B newest"));
  expect(screen.queryByText("stale A")).toBeNull();
  expect(
    screen
      .getByRole("button", { name: `${b.path} · Merge-base → HEAD` })
      .getAttribute("aria-pressed"),
  ).toBe("true");
});

it("makes identical reselection idempotent, ignores unrelated facts, and refreshes same-path bytes on relevant bursts", async () => {
  const { store } = mount();
  const initial = await selectA();
  choose();
  choose();
  act(() => {
    store.dispatch(allReposGitStatusRefreshed([]));
    store.dispatch(comparisonInvalidated("/workspace/epics/other/trace.md"));
  });
  expect(viewer()).toBe(initial);
  expect(readGitComparisonFile).toHaveBeenCalledTimes(1);
  expect(observeGitComparison).toHaveBeenCalledTimes(1);
  vi.mocked(readGitComparisonFile).mockResolvedValue({
    original: "base",
    modified: "same path new bytes",
    notice: null,
  });
  act(() => {
    for (let i = 0; i < 20; i++) store.dispatch(comparisonInvalidated("/repo/src/a.ts"));
  });
  await waitFor(() => expect(viewer().textContent).toContain("same path new bytes"));
  expect(observeGitComparison).toHaveBeenCalledTimes(2);
  expect(readGitComparisonFile).toHaveBeenCalledTimes(2);
  expect(viewer()).toBe(initial);
});

it("allows slow selected content to settle before queued metadata, preventing starvation under sustained hints", async () => {
  const { store } = mount();
  await selectA();
  const slow = deferred<GitComparisonContent>();
  vi.mocked(readGitComparisonFile).mockReturnValueOnce(slow.promise);
  await refresh();
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
  act(() => {
    for (let i = 0; i < 30; i++) store.dispatch(comparisonInvalidated(null));
  });
  expect(observeGitComparison).toHaveBeenCalledTimes(2);
  // A direct caller cannot start competing metadata either.
  const { readTaskComparisons } = await import("../features/git/state/gitThunks");
  const contextId = Object.keys(store.getState().git.comparisonContexts)[0];
  await act(async () => {
    await store.dispatch(
      readTaskComparisons({
        contextId,
        roots: [{ root: "/repo", base: "main" }],
        refreshTarget: false,
      }),
    );
  });
  expect(observeGitComparison).toHaveBeenCalledTimes(2);
  vi.mocked(readGitComparisonFile).mockResolvedValue({
    original: "base",
    modified: "eventual newest bytes",
    notice: null,
  });
  await act(async () =>
    slow.resolve({ original: "base", modified: "accepted slow bytes", notice: null }),
  );
  await waitFor(() => expect(viewer().textContent).toContain("eventual newest bytes"));
  expect(observeGitComparison).toHaveBeenCalledTimes(3);
});

it("coalesces invalidation during in-flight metadata without losing the newest change", async () => {
  const { store } = mount();
  await selectA();
  const pending = deferred<GitComparison>();
  vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
  await refresh();
  act(() => {
    for (let i = 0; i < 10; i++) store.dispatch(comparisonInvalidated("/repo/src/a.ts"));
  });
  expect(observeGitComparison).toHaveBeenCalledTimes(2);
  await act(async () => pending.resolve(observation()));
  await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(3));
});

it("preserves Show more window, selection, expansion and viewer while inactive without watcher interest", async () => {
  const entries = Array.from({ length: 150 }, (_, n) => ({
    ...a,
    path: `file-${n}.ts`,
    scope: "unstaged" as const,
  }));
  vi.mocked(observeGitComparison).mockResolvedValue(observation({ localEntries: entries }));
  const { rerender, element, store } = mount();
  await screen.findByRole("heading", { name: "Uncommitted (150)" });
  fireEvent.click(screen.getByRole("button", { name: "Show more files" }));
  choose("file-149.ts", "Index → Disk");
  const initial = await screen.findByTestId("cockpit-git-read-only-diff-viewer");
  const toggle = screen.getByTitle("Collapse repo");
  fireEvent.click(toggle);
  rerender(element(false));
  expect(
    isGitSurfaceLive({
      tabs: { byId: {} },
      workspace: { summary: null, expandedPaths: [] },
      git: store.getState().git,
    }),
  ).toBe(false);
  act(() => {
    window.dispatchEvent(new Event("focus"));
    store.dispatch(comparisonInvalidated(null));
  });
  expect(observeGitComparison).toHaveBeenCalledTimes(1);
  rerender(element(true));
  expect(viewer()).toBe(initial);
  expect(screen.getByTitle("Expand repo").getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(screen.getByTitle("Expand repo"));
  expect(
    screen.getByRole("button", { name: "file-149.ts · Index → Disk" }).getAttribute("aria-pressed"),
  ).toBe("true");
  await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(2));
  expect(screen.getByRole("button", { name: "file-149.ts · Index → Disk" })).toBeTruthy();
});

it("retains immutable rename endpoints but never reuses content for a different rename identity", async () => {
  const renamed = { ...a, path: "src/new.ts", oldPath: "src/old.ts", status: "R100" };
  vi.mocked(observeGitComparison).mockResolvedValue(observation({ branchEntries: [renamed] }));
  mount();
  await screen.findByRole("button", { name: "src/new.ts · Merge-base → HEAD" });
  choose("src/new.ts");
  const initial = await screen.findByTestId("cockpit-git-read-only-diff-viewer");
  vi.mocked(observeGitComparison).mockResolvedValueOnce(
    observation({ branchEntries: [{ ...renamed, status: "R90" }] }),
  );
  await refresh();
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
  expect(viewer()).toBe(initial);
  vi.mocked(observeGitComparison).mockResolvedValueOnce(
    observation({ branchEntries: [{ ...renamed, oldPath: "src/other.ts" }] }),
  );
  await refresh();
  await screen.findByText("Comparison no longer available");
  expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  expect(readGitComparisonFile).toHaveBeenCalledTimes(2);
});

it("explains authoritative disappearance and preserves unsupported content semantics rather than stale invented bytes", async () => {
  mount();
  await selectA();
  vi.mocked(observeGitComparison).mockResolvedValueOnce(observation({ branchEntries: [b] }));
  await refresh();
  await screen.findByText("Comparison no longer available");
  expect(screen.queryByText("Pick a changed file")).toBeNull();
  expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  vi.mocked(readGitComparisonFile).mockResolvedValueOnce({
    original: null,
    modified: null,
    notice: "Binary content is unavailable",
  });
  choose(b.path);
  await screen.findAllByText("Binary content is unavailable");
  expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
});

it("canonicalizes root ordering without resetting a mounted review, while real task changes reject old responses", async () => {
  const roots = [
    { root: "/repo", base: "main" },
    { root: "/second", base: "main" },
  ];
  const { rerender, element, store } = mount(roots);
  expect(await screen.findAllByRole("heading", { name: "Committed (2)" })).toHaveLength(2);
  fireEvent.click(screen.getAllByRole("button", { name: `${a.path} · Merge-base → HEAD` })[0]);
  const initial = await screen.findByTestId("cockpit-git-read-only-diff-viewer");
  rerender(element(true, [...roots].reverse()));
  expect(viewer()).toBe(initial);
  expect(observeGitComparison).toHaveBeenCalledTimes(2);
  const pending = deferred<GitComparison>();
  vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
  fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
  await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(3));
  rerender(
    <Provider store={store}>
      <TaskCockpitGitStateTab
        key="other-task"
        taskPath="/other"
        roots={[]}
        view={{ status: "no-task-repos", repos: [], changedFileCount: 0 }}
        onRevealFile={vi.fn()}
      />
    </Provider>,
  );
  await act(async () => pending.resolve(observation()));
  expect(screen.queryByTestId("cockpit-git-read-only-diff-viewer")).toBeNull();
  expect(
    Object.values(store.getState().git.comparisonContexts).every(
      (context) => !context.active || context.selected === null,
    ),
  ).toBe(true);
});
