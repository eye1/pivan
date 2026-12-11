import { createRef, useState } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { Sidebar } from "../surfaces/Sidebar";
import {
  allReposGitStatusRefreshed,
  gitDiffPathSelected,
  gitInventoryLoadStarted,
} from "../features/git/state/gitSlice";
import { loadSourceDirectory } from "../features/workspace";
import { gitDiffTabOpened } from "../features/editor/state/tabsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  cockpitRailPanelSet,
  sidebarHiddenSet,
  sidebarViewChanged,
} from "../store/slices/uiPrefsSlice";
import * as source from "../services/sourceBrowser";
import * as workspace from "../services/workspace";
import * as git from "../services/git";
import type { FileTreeEntry, TaskSummary } from "../types";
import { renderWithProviders, installResizeObserverMock } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeTaskSummary, makeKanbanMetadata, makePivanWorkspaceWithTasks } from "./factories";
import { resourceCheckout, resourceGit, resourceRepo } from "./factories/taskResources";

vi.mock("../services/sourceBrowser");
vi.mock("../services/workspace");
vi.mock("../services/git");
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionsSidebarPane: () => null }));
vi.mock("../features/workspace/hooks/useResolveGitHubUrl", () => ({
  useResolveGitHubUrl: () => ({ resolve: async () => null }),
}));

const checkout = resourceCheckout();
const primary = resourceCheckout("app", "primary");
const other = resourceCheckout("other");
const catalog = [checkout, primary, other];
const scrollIntoView = vi.fn();
const dirty = (repo = checkout) =>
  resourceGit(repo, {
    files: [{ path: `${repo.path}/change.txt`, repoRelativePath: "change.txt", status: "M" }],
  });
const task = makeTaskSummary({
  kanban: makeKanbanMetadata({ repositories: [resourceRepo(), resourceRepo("other")] }),
});
const next = makeTaskSummary({
  id: "T0002",
  path: "/ws/epics/E0001-test/T0002-next",
  kanban: null,
});
const summary = (...tasks: TaskSummary[]) =>
  makePivanWorkspaceWithTasks(tasks, { epicId: "E0001", epicSlug: "test" });
const scratch = "/ws/scratch.noindex/E0001/T0001";
const artifacts = "/ws/artifacts/E0001/T0001";
const legacy = `${task.path}/content`;
const entry = (path: string, isDirectory = true): FileTreeEntry => ({
  path,
  name: path.split("/").at(-1)!,
  isDirectory,
  isFile: !isDirectory,
});
const listings: Record<string, FileTreeEntry[]> = {};
for (const [folder, child] of [
  [scratch, "smoke.log"],
  [artifacts, null],
  [legacy, "input.md"],
] as const) {
  listings[folder] = child ? [entry(`${folder}/${child}`, false)] : [];
  for (let path = folder; path !== "/ws";) {
    const parent = path.slice(0, path.lastIndexOf("/"));
    const rows = (listings[parent] ??= []);
    if (!rows.some((row) => row.path === path)) rows.push(entry(path));
    path = parent;
  }
}
const worktreeButton = /^Reveal app · Worktree/;
const gitButton = /^Open app · Worktree.*Git view/;
const readCatalog = vi.mocked(source.readSourceCatalog);
const readSource = vi.mocked(source.readSourceDirectory);
const readLocal = vi.mocked(workspace.readWorkspaceDirectory);
const readGit = vi.mocked(git.listAllGitChanges);

function Browser() {
  const [search, setSearch] = useState(true);
  return (
    <Sidebar
      isFileSearchVisible={search}
      setIsFileSearchVisible={setSearch}
      fileSearchQuery="old query"
      setFileSearchQuery={vi.fn()}
      fileSearchResults={[]}
      isSearchingFiles={false}
      projectTreeRef={createRef()}
      fileSearchInputRef={createRef()}
    />
  );
}

function setup(mode: "kanban" | "cockpit" = "kanban", displayed = task) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(summary(displayed, next)));
  store.dispatch(sidebarHiddenSet(true));
  const onOpenArtifact = vi.fn();
  const content = (current = displayed) => (
    <>
      <Browser />
      <KanbanTaskDetailContent
        card={deriveKanbanCards(summary(current).epics)[0]}
        mode={mode}
        onOpenArtifact={onOpenArtifact}
      />
    </>
  );
  const view = renderWithProviders(content(), { store });
  const resources = () => within(screen.getByRole("region", { name: "Task resources" }));
  const button = (name: string | RegExp) => resources().getByRole("button", { name });
  return {
    ...view,
    store,
    state: store.getState,
    resources,
    button,
    onOpenArtifact,
    content,
    refresh: () => fireEvent.click(button("Refresh resources")),
    enabled: (name: string | RegExp) => waitFor(() => expect(button(name)).toBeEnabled()),
  };
}

function hold<T>(mock: { mockReturnValueOnce(value: Promise<T>): unknown }) {
  let finish!: (value: T) => void;
  mock.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  return finish;
}

beforeEach(() => {
  vi.resetAllMocks();
  installResizeObserverMock();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
  readCatalog.mockResolvedValue(catalog);
  readSource.mockImplementation(async (path) => [entry(`${path}/source child`)]);
  readLocal.mockImplementation(async (path) => listings[path] ?? []);
  readGit.mockResolvedValue([resourceGit(checkout), resourceGit(other)]);
  vi.mocked(source.sourceDirectoryMissing).mockResolvedValue(false);
  vi.mocked(workspace.workspaceDirectoryMissing).mockResolvedValue(false);
});

const context = ({
  tabs,
  git,
  selection,
  sessions,
  harness,
  uiPrefs,
}: ReturnType<ReturnType<typeof setup>["state"]>) => ({
  tabs,
  git,
  selection,
  sessions,
  harness,
  panel: uiPrefs.activeCockpitRailPanel,
});

describe.each(["kanban", "cockpit"] as const)("%s Task resources journeys", (mode) => {
  it("reveals only on explicit click, opens exact contents and does not retarget Details", async () => {
    const view = setup(mode);
    await view.enabled(worktreeButton);
    act(() => {
      view.store.dispatch(gitDiffTabOpened({ path: `${other.path}/change.txt` }));
      view.store.dispatch(cockpitRailPanelSet("details"));
    });
    const before = context(view.state());
    expect(view.state().uiPrefs.sidebarHidden).toBe(true);
    expect(view.state().sourceBrowser.selected).toBeNull();
    expect(view.button(/^Reveal other · Primary clone/)).toBeDisabled();
    for (const [label, target] of [
      [worktreeButton, checkout.path],
      [/^Reveal app · Primary clone/, primary.path],
    ] as const) {
      fireEvent.click(view.button(label));
      await waitFor(() => expect(view.state().sourceBrowser.selected).toBe(target));
      expect(view.state().sourceBrowser.expanded).toContain(target);
      expect(
        within(screen.getByRole("tabpanel", { name: "Sources" })).getAllByText("source child")
          .length,
      ).toBeGreaterThan(0);
    }
    for (const [label, path, child] of [
      ["Scratch", scratch, "smoke.log"],
      ["Artifacts", artifacts, null],
      ["Legacy content", legacy, "input.md"],
    ] as const) {
      const name = `Reveal ${label} in Workspace: ${path}`;
      await view.enabled(name);
      fireEvent.click(view.button(name));
      await waitFor(() => expect(view.state().workspace.projectSelectedPath).toBe(path));
      expect(view.state().workspace.expandedPaths).toContain(path);
      const tree = within(screen.getByRole("tabpanel", { name: "Workspace" }));
      if (child) expect(tree.getByText(child)).toBeVisible();
    }
    expect(view.state().uiPrefs.sidebarHidden).toBe(false);
    expect(screen.queryByPlaceholderText("Search files…")).not.toBeInTheDocument();
    expect(context(view.state())).toEqual(before);
    expect(workspace.createWorkspaceDirectory).not.toHaveBeenCalled();
    expect(view.onOpenArtifact).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
    expect(view.onOpenArtifact).toHaveBeenCalledWith(task, "checklist.md");
  });

  it("opens the exact dirty Git group, including after collapse, without changing selected context", async () => {
    readGit.mockResolvedValue([dirty(), dirty(other)]);
    const view = setup(mode);
    await view.enabled(gitButton);
    act(() => {
      view.store.dispatch(gitDiffPathSelected(`${other.path}/change.txt`));
      view.store.dispatch(gitDiffTabOpened({ path: `${other.path}/change.txt` }));
    });
    const before = context(view.state());
    const button = view.button(gitButton);
    fireEvent.click(button);
    const [target, neighbor] = screen.getAllByRole("button", { name: /^task worktree/ });
    expect(neighbor).toHaveAttribute("aria-expanded", "true");
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: "nearest", inline: "nearest" });
    expect(scrollIntoView.mock.contexts[0]).toBe(target.closest(".diff-repo-group"));
    fireEvent.click(target);
    act(() => void view.store.dispatch(allReposGitStatusRefreshed([dirty(), dirty(other)])));
    expect(target).toHaveAttribute("aria-expanded", "false");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    fireEvent.click(button);
    expect(target).toHaveAttribute("aria-expanded", "true");
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
    expect(context(view.state())).toEqual(before);
    expect(git.commitAndPushAll).not.toHaveBeenCalled();
  });

  it.each(["task switch", "browse elsewhere", "open Git view"])(
    "does not navigate on late completion after %s",
    async (change) => {
      readGit.mockResolvedValue([dirty(), resourceGit(other)]);
      const view = setup(mode);
      await view.enabled(worktreeButton);
      const finish = hold(readSource);
      fireEvent.click(view.button(worktreeButton));
      expect(view.resources().getByText("Revealing…")).toBeVisible();
      await vi.waitFor(() => expect(readSource).toHaveBeenCalledTimes(4));
      if (change === "task switch") view.rerender(view.content(next));
      else if (change === "open Git view") fireEvent.click(view.button(gitButton));
      else act(() => void view.store.dispatch(sidebarViewChanged("tasks")));
      expect(view.resources().queryByRole("status")).toBeNull();
      await act(async () => finish([]));
      expect(view.state().sourceBrowser.selected).toBeNull();
      if (change === "task switch") {
        expect(view.resources().queryByRole("status")).toBeNull();
        expect(view.button("Reveal Worktree in Sources")).toHaveAccessibleDescription(
          "No task repository metadata recorded.",
        );
      } else {
        expect(view.resources().getByRole("status")).toHaveTextContent(/Browsing intent changed/);
        expect(view.state().uiPrefs.sidebarView).toBe(
          change === "open Git view" ? "diff" : "tasks",
        );
        view.refresh();
        expect(view.resources().queryByRole("status")).toBeNull();
      }
    },
  );
});

describe("Task resources UI contract", () => {
  it("keeps paths separate from focusable hints, with worktree Git preceding reveal", async () => {
    readLocal.mockImplementation(async (path) =>
      path === task.path ? [] : (listings[path] ?? []),
    );
    const finish = hold(readCatalog);
    const view = setup();
    const tooltip = () => screen.getByRole("tooltip");
    const escape = () => {
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).toBeNull();
    };
    const loading = view.button(worktreeButton);
    expect(loading).toHaveAccessibleDescription("Loading admitted source catalog…");
    fireEvent.mouseEnter(loading.parentElement!);
    expect(tooltip()).toHaveTextContent("Loading admitted source catalog…");
    fireEvent.mouseLeave(loading.parentElement!);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(loading.parentElement!);
    fireEvent.keyDown(document, { key: "Enter" });
    expect(tooltip()).toBeVisible();
    escape();
    await act(async () => finish(catalog));
    await view.enabled(worktreeButton);
    const rows = view.resources().getAllByRole("listitem");
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      const section = within(row);
      const reveal = section.getByRole("button", { name: /^Reveal / });
      const git = section.queryByRole("button", { name: /^Open .*in Git view/ });
      expect(section.getAllByRole("button")).toEqual(git ? [git, reveal] : [reveal]);
      expect(row).toContainElement(
        document.getElementById(reveal.getAttribute("aria-describedby")!),
      );
    }
    const reason = "This folder is missing or cannot be browsed in Workspace.";
    const unavailable = view.button(/^Reveal Legacy content/);
    expect(unavailable).toBeDisabled();
    expect(unavailable).toHaveAccessibleDescription(reason);
    const row = unavailable.closest("li")!;
    expect(within(row).getByText(legacy)).toBeVisible();
    expect(within(row).getByText(reason)).not.toBeVisible();
    const trigger = unavailable.parentElement!;
    expect(trigger).toHaveAttribute("tabindex", "0");
    act(() => trigger.focus());
    fireEvent.scroll(window);
    fireEvent.resize(window);
    expect(tooltip()).toHaveTextContent(reason);
    fireEvent.mouseEnter(trigger);
    fireEvent.mouseLeave(trigger);
    expect(tooltip()).toBeVisible();
    escape();
    act(() => trigger.blur());
    fireEvent.click(unavailable);
    expect(view.state().workspace.projectSelectedPath).toBeNull();
    const identity = view.resources().getAllByRole("group", { name: /^Worktree details/ })[0];
    act(() => identity.focus());
    for (const text of [
      "Repository: app",
      "Branch: task/feature",
      "Checkout: task worktree",
      checkout.path,
    ])
      expect(tooltip()).toHaveTextContent(text);
    const unavailableGit = view.button(gitButton);
    expect(unavailableGit).toHaveAccessibleDescription("No changes for this checkout in Git view.");
    expect(unavailableGit).toBeDisabled();
    view.rerender(view.content(next));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() =>
      view
        .resources()
        .getByRole("group", { name: /^Worktree details/ })
        .focus(),
    );
    expect(tooltip()).toHaveTextContent("Repository: not recorded");
    expect(tooltip()).toHaveTextContent("Branch: not recorded or uncertain");
    expect(tooltip()).not.toHaveTextContent(checkout.path);
  });

  it("keeps focus and exact rows during refresh and checks again on Details reopen", async () => {
    const view = setup();
    await view.enabled(worktreeButton);
    const button = view.button(worktreeButton);
    const row = button.closest("li")!;
    const hint = within(row).getByRole("group", { name: /^Worktree details/ });
    act(() => hint.focus());
    const first = readSource.mock.calls.length;
    const finish = hold(readCatalog);
    view.refresh();
    expect(button).toBeEnabled();
    expect(hint).toHaveFocus();
    expect(view.button(worktreeButton)).toBe(button);
    await act(async () => finish(catalog));
    expect(view.button(worktreeButton).closest("li")).toBe(row);
    expect(readSource).toHaveBeenCalledTimes(first + 3);
    const localReads = readLocal.mock.calls.length;
    await act(async () => {
      await view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
      view.store.dispatch(gitInventoryLoadStarted());
      view.store.dispatch(allReposGitStatusRefreshed([dirty(), dirty(other)]));
    });
    expect(view.button(worktreeButton)).toBe(button);
    expect(readSource).toHaveBeenCalledTimes(first + 3);
    expect(readLocal).toHaveBeenCalledTimes(localReads);
    expect(view.state().sourceBrowser.selected).toBeNull();
    view.rerender(<Browser />);
    view.rerender(view.content());
    await view.enabled(worktreeButton);
    expect(readSource).toHaveBeenCalledTimes(first + 6);
  });

  it.each(["catalog", "inventory"] as const)(
    "keeps the last completed %s error until retry settles",
    async (surface) => {
      readGit.mockResolvedValue([dirty(), resourceGit(other)]);
      const view = setup();
      await view.enabled(gitButton);
      (surface === "catalog" ? readCatalog : readGit).mockRejectedValueOnce(
        new Error("Check denied"),
      );
      view.refresh();
      const reveal = view.button(worktreeButton);
      await waitFor(() => expect(reveal).toHaveAccessibleDescription(/Check denied/));
      const resume =
        surface === "catalog"
          ? (() => {
              const finish = hold(readCatalog);
              return () => finish(catalog);
            })()
          : (() => {
              const finish = hold(readGit);
              return () => finish([dirty(), resourceGit(other)]);
            })();
      view.refresh();
      expect(reveal).toBeDisabled();
      expect(view.button(gitButton)).toBeDisabled();
      expect(reveal).toHaveAccessibleDescription(/Check denied/);
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
      await act(async () => resume());
      await view.enabled(gitButton);
      expect(reveal).toBeEnabled();
    },
  );

  it("does not carry pending retry errors or a removed task's affordances across context changes", async () => {
    const view = setup();
    await view.enabled(worktreeButton);
    readCatalog.mockRejectedValueOnce(new Error("Old catalog error"));
    view.refresh();
    await waitFor(() =>
      expect(view.button(worktreeButton)).toHaveAccessibleDescription(/Old catalog error/),
    );
    const finish = hold(readCatalog);
    act(() => {
      void view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
      view.store.dispatch(gitInventoryLoadStarted());
      view.store.dispatch(workspaceLoaded(summary(next)));
    });
    expect(view.button(gitButton)).toBeDisabled();
    expect(view.button(gitButton)).toHaveAccessibleDescription(
      "Task is not present in the selected workspace.",
    );
    view.rerender(view.content({ ...task, kanban: null }));
    expect(view.button("Reveal Worktree in Sources")).toHaveAccessibleDescription(
      "No task repository metadata recorded.",
    );
    expect(view.resources().queryByText(/Old catalog error/)).toBeNull();
    view.rerender(view.content(next));
    await view.enabled(/^Reveal Scratch/);
    await act(async () => finish(catalog));
  });

  it("labels each worktree and preserves branch context identity across allocation reordering", async () => {
    const a = { ...resourceRepo("app", "task/a"), baseBranch: "main" };
    const b = { ...resourceRepo("app", "task/b"), baseBranch: "release" };
    const withRepos = (...repositories: (typeof a)[]) => ({
      ...task,
      kanban: makeKanbanMetadata({ repositories }),
    });
    readCatalog.mockResolvedValue([primary, checkout, { ...other, repository: "app" }]);
    readGit.mockResolvedValue([
      resourceGit(checkout, { branch: "task/a" }),
      resourceGit(other, { branch: "task/b", repoName: "app" }),
    ]);
    const view = setup("kanban", withRepos(a, b));
    const rows = () =>
      within(screen.getByRole("list", { name: "Repository branch context" })).getAllByRole(
        "listitem",
      );
    const first = rows()[0];
    expect(first).toHaveTextContent("base main");
    expect(rows()[1]).toHaveTextContent("base release");
    await view.enabled(/^Reveal app · Worktree · task\/b/);
    for (const [branch, path] of [
      ["task/a", checkout.path],
      ["task/b", other.path],
    ]) {
      const row = view.button(new RegExp(`^Reveal app · Worktree · ${branch}`)).closest("li")!;
      expect(within(row).getByText(branch)).toBeVisible();
      expect(within(row).getByText(path)).toBeVisible();
    }
    view.rerender(view.content(withRepos(b, a)));
    expect(rows()[1]).toBe(first);
    expect(
      view.resources().getAllByRole("button", { name: /^Reveal app · Primary clone/ }),
    ).toHaveLength(1);
  });
});
