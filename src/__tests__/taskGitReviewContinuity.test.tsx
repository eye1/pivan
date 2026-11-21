import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { Fragment, StrictMode } from "react";
import * as diffRows from "../shared/rendering/diffRows";
import { createTestStore } from "./factories";
import { TaskCockpitGitStateTab } from "../features/cockpit/ui/TaskCockpitGitStateTab";
import {
  observeGitComparison,
  observeLocalGitComparison,
  readGitComparisonFile,
} from "../services/git";
import { allReposGitStatusRefreshed, comparisonInvalidated } from "../features/git/state/gitSlice";
import { isGitSurfaceLive } from "../features/workspace/domain/fileWatcherRoutes";
import type { GitComparison, GitComparisonContent, GitComparisonEntry } from "../shared/git";

vi.mock("../services/git", async (original) => ({
  ...(await original<typeof import("../services/git")>()),
  observeGitComparison: vi.fn(),
  observeLocalGitComparison: vi.fn(),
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
    // No local rows: the initial default (T1839) then lands on the first Committed row.
    localEntries: [],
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
      repos: roots.map(({ root }) => ({
        repoRoot: root,
        displayName: "project",
        rootKind: "feature-worktree" as const,
        rootKindLabel: "Feature worktree",
        repoName: "project",
        worktreeName: "repo",
        branch: "feature",
        upstream: null,
        aheadBy: null,
        behindBy: null,
        files: [],
      })),
      repoLabels: roots.map(() => "project"),
    },
    onRevealFile: reveal,
  };
  const element = (active = true, nextRoots = roots) => (
    <Provider stabilityCheck="always" store={store}>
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
  // Legacy scenarios model one atomic observation. Mirror that fixture into the
  // two transport parts; independent local/provider timing has dedicated tests.
  vi.mocked(observeLocalGitComparison).mockImplementation(async () => {
    const value: GitComparison = await vi.mocked(observeGitComparison).mock.results.at(-1)!.value;
    return { ...value, target: null, branchEntries: [], branchError: "Branch validation pending" };
  });
  // Modeled layout only: jsdom does not implement WebKit hidden geometry.
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(function (
    this: HTMLElement,
  ) {
    return (this.closest("[hidden]")
      ? []
      : [new DOMRect(0, 0, 500, 500)]) as unknown as DOMRectList;
  });
  vi.mocked(observeGitComparison).mockImplementation(async (root) => observation({ root }));
  vi.mocked(readGitComparisonFile).mockResolvedValue(content);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("shows the actual retained A bytes immediately on file ABA, then validates natively", async () => {
  mount();
  await selectA();
  choose(b.path);
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
  const pending = deferred<GitComparisonContent>();
  vi.mocked(readGitComparisonFile).mockReturnValueOnce(pending.promise);
  choose();
  expect(viewer().textContent).toContain("before");
  expect(screen.getByText(/src\/a.ts/)).toBeTruthy();
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(3));
  await act(async () => pending.resolve({ ...content, modified: "const genuinelyNew = 3;\n" }));
  await waitFor(() => expect(viewer().textContent).toContain("genuinelyNew"));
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
    <Provider stabilityCheck="always" store={store}>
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

it.each([
  ["task", false],
  ["surface", false],
  ["surface", true],
] as const)(
  "preserves the last measurable review after hidden %s detach (StrictMode=%s), including pending/error return and newer scroll",
  async (detach, strict) => {
    const store = createTestStore();
    const Mode = strict ? StrictMode : Fragment;
    const element = (task = "/task", active = true) => (
      <Provider stabilityCheck="always" store={store}>
        <Mode>
          <section hidden={!active} style={!active ? { display: "none" } : undefined}>
            <TaskCockpitGitStateTab
              key={task}
              taskPath={task}
              roots={[{ root: "/repo", base: "main" }]}
              view={{ status: "clean", changedFileCount: 0, repos: [], repoLabels: ["repo"] }}
              onRevealFile={vi.fn()}
              active={active}
            />
          </section>
        </Mode>
      </Provider>
    );
    let panel = render(element());
    const initial = await selectA();
    const list = panel.container.querySelector<HTMLElement>(".task-cockpit-git-repos")!;
    // Model actual WebKit getters returning zero once an ancestor is hidden.
    for (const [node, key] of [
      [list, "scrollTop"],
      [initial, "scrollTop"],
      [initial, "scrollLeft"],
    ] as const) {
      let value = 0;
      Object.defineProperty(node, key, {
        configurable: true,
        get: () => (node.closest("[hidden]") ? 0 : value),
        set: (next: number) => {
          value = next;
        },
      });
    }
    list.scrollTop = 95;
    fireEvent.scroll(list);
    initial.scrollTop = 150;
    initial.scrollLeft = 80;
    fireEvent.scroll(initial);
    panel.rerender(element("/task", false));
    expect([list.scrollTop, initial.scrollTop, initial.scrollLeft]).toEqual([0, 0, 0]);
    fireEvent.scroll(initial); // Hidden synthetic/native events must not erase the snapshot.
    if (detach === "task") panel.rerender(element("/other", false));
    else panel.unmount();
    const retained = Object.values(store.getState().git.comparisonContexts).find(
      (c) => c.taskPath === "/task",
    )!;
    expect(retained.review.viewport).toEqual({ listTop: 95, viewerTop: 150, viewerLeft: 80 });
    const pending = deferred<GitComparison>();
    vi.mocked(observeGitComparison).mockReturnValueOnce(pending.promise);
    if (detach === "task") panel.rerender(element());
    else panel = render(element());
    const returned = viewer();
    const returnedList = panel.container.querySelector<HTMLElement>(".task-cockpit-git-repos")!;
    expect([returnedList.scrollTop, returned.scrollTop, returned.scrollLeft]).toEqual([
      95, 150, 80,
    ]);
    expect(returned.textContent).toContain("after");
    expect(screen.getByText(/Read at HEAD aaaaaaaa/)).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: `${a.path} · Merge-base → HEAD` })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    await waitFor(() => expect(observeGitComparison).toHaveBeenCalledTimes(2));
    returned.scrollTop = 210;
    returned.scrollLeft = 30;
    returnedList.scrollTop = 65;
    fireEvent.scroll(returned);
    fireEvent.scroll(returnedList);
    await act(async () => pending.reject(new Error("return root offline")));
    await screen.findByText(/Last-known \/ incomplete:.*return root offline/);
    expect([returnedList.scrollTop, returned.scrollTop, returned.scrollLeft]).toEqual([
      65, 210, 30,
    ]);
    expect(screen.getByText(/Read at HEAD aaaaaaaa/)).toBeTruthy();
    // A deliberate visible zero replaces the earlier nonzero fallback.
    returnedList.scrollTop = returned.scrollTop = returned.scrollLeft = 0;
    fireEvent.scroll(returned);
    fireEvent.scroll(returnedList);
    panel.rerender(element("/task", false));
    panel.unmount();
    expect(
      Object.values(store.getState().git.comparisonContexts).find((c) => c.taskPath === "/task")!
        .review.viewport,
    ).toEqual({ listTop: 0, viewerTop: 0, viewerLeft: 0 });
  },
);

it("starts an unopened review at zero and resets only viewer offsets on semantic replacement", async () => {
  const { container, store, unmount } = mount();
  const initial = await selectA();
  const list = container.querySelector<HTMLElement>(".task-cockpit-git-repos")!;
  expect([list.scrollTop, initial.scrollTop, initial.scrollLeft]).toEqual([0, 0, 0]);
  list.scrollTop = 95;
  initial.scrollTop = 150;
  initial.scrollLeft = 80;
  fireEvent.scroll(initial);
  choose(b.path);
  await waitFor(() => expect(readGitComparisonFile).toHaveBeenCalledTimes(2));
  expect([list.scrollTop, viewer().scrollTop, viewer().scrollLeft]).toEqual([95, 0, 0]);
  unmount();
  expect(Object.values(store.getState().git.comparisonContexts)[0].review.viewport).toEqual({
    listTop: 95,
    viewerTop: 0,
    viewerLeft: 0,
  });
});

it("retains the real unified highlighted viewer, navigation and scroll across pending/reordered/status-only replacements", async () => {
  // This assertion needs a cold input, not bytes warmed by earlier review tests.
  vi.mocked(readGitComparisonFile).mockResolvedValue({
    original: "const coldReviewBefore = 1;\n",
    modified: "const coldReviewAfter = 2;\n",
    notice: null,
  });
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

it("makes identical reselection idempotent, ignores unrelated facts, and refreshes same-path local bytes on relevant bursts", async () => {
  vi.mocked(observeGitComparison).mockImplementation(async (root) =>
    observation({ root, localEntries: [{ ...a, scope: "unstaged" }] }),
  );
  const { store } = mount();
  await screen.findByRole("button", { name: `${a.path} · Index → Disk` });
  choose(a.path, "Index → Disk");
  const initial = await screen.findByTestId("cockpit-git-read-only-diff-viewer");
  choose(a.path, "Index → Disk");
  choose(a.path, "Index → Disk");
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

it("allows slow selected local content to settle before queued metadata, preventing starvation under sustained hints", async () => {
  vi.mocked(observeGitComparison).mockImplementation(async (root) =>
    observation({ root, localEntries: [{ ...a, scope: "unstaged" }] }),
  );
  const { store } = mount();
  await screen.findByRole("button", { name: `${a.path} · Index → Disk` });
  choose(a.path, "Index → Disk");
  await screen.findByTestId("cockpit-git-read-only-diff-viewer");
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
  const toggle = screen.getByRole("button", { name: "Collapse project · feature" });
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
  const expand = screen.getByRole("button", { name: "Expand project · feature" });
  expect(expand).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(expand);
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
    <Provider stabilityCheck="always" store={store}>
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
