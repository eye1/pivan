import { createRef, useState } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { KanbanTaskDetailContent } from "../features/kanban/ui/KanbanTaskDetailContent";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { Sidebar } from "../surfaces/Sidebar";
import {
  allReposGitStatusRefreshed,
  allReposGitStatusLoadFailed,
  gitDiffPathSelected,
  gitInventoryLoadStarted,
} from "../features/git/state/gitSlice";
import { gitDiffTabOpened } from "../features/editor/state/tabsSlice";
import { renderWithProviders, installResizeObserverMock } from "./test-utils";
import { createTestStore } from "./factories/store";
import {
  makeTaskSummary,
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
} from "./factories/index";
import { resourceCheckout, resourceGit, resourceRepo } from "./factories/taskResources";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { loadSourceDirectory } from "../features/workspace";
import {
  sidebarHiddenSet,
  sidebarViewChanged,
  gitRepositoryRevealed,
  cockpitRailPanelSet,
} from "../store/slices/uiPrefsSlice";
import * as sourceService from "../services/sourceBrowser";
import * as workspaceService from "../services/workspace";
import * as gitService from "../services/git";
import type { FileTreeEntry, TaskSummary } from "../types";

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
const scratch = "/ws/scratch.noindex/E0001/T0001";
const scrollIntoView = vi.fn();
const dirty = (source = checkout) =>
  resourceGit(source, {
    files: [{ path: `${source.path}/change.txt`, repoRelativePath: "change.txt", status: "M" }],
  });
const entry = (path: string, directory = true): FileTreeEntry => ({
  path,
  name: path.split("/").pop()!,
  isDirectory: directory,
  isFile: !directory,
});
const listings: Record<string, FileTreeEntry[]> = {
  "/ws": [entry("/ws/scratch.noindex"), entry("/ws/artifacts"), entry("/ws/epics")],
  "/ws/artifacts": [entry("/ws/artifacts/E0001")],
  "/ws/artifacts/E0001": [entry("/ws/artifacts/E0001/T0001")],
  "/ws/artifacts/E0001/T0001": [],
  "/ws/epics": [entry("/ws/epics/E0001-test")],
  "/ws/epics/E0001-test": [entry("/ws/epics/E0001-test/T0001-test")],
  "/ws/epics/E0001-test/T0001-test": [entry("/ws/epics/E0001-test/T0001-test/content")],
  "/ws/epics/E0001-test/T0001-test/content": [
    entry("/ws/epics/E0001-test/T0001-test/content/input.md", false),
  ],
  "/ws/scratch.noindex": [entry("/ws/scratch.noindex/E0001")],
  "/ws/scratch.noindex/E0001": [entry(scratch)],
  [scratch]: [entry(`${scratch}/smoke.log`, false)],
};
const task = makeTaskSummary({
  kanban: makeKanbanMetadata({ repositories: [resourceRepo(), resourceRepo("other")] }),
});
const resourceSummary = (tasks: TaskSummary[]) =>
  makePivanWorkspaceWithTasks(tasks, { epicId: "E0001", epicSlug: "test" });
const summary = resourceSummary([task]);
const card = deriveKanbanCards(summary.epics)[0];
function Browser({ search = false }: { search?: boolean }) {
  const [isFileSearchVisible, setIsFileSearchVisible] = useState(search);
  return (
    <Sidebar
      isFileSearchVisible={isFileSearchVisible}
      setIsFileSearchVisible={setIsFileSearchVisible}
      fileSearchQuery={search ? "old query" : ""}
      setFileSearchQuery={vi.fn()}
      fileSearchResults={[]}
      isSearchingFiles={false}
      projectTreeRef={createRef()}
      fileSearchInputRef={createRef()}
    />
  );
}
function setup(mode: "kanban" | "cockpit", displayedTask = task) {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(resourceSummary([displayedTask])));
  store.dispatch(sidebarHiddenSet(true));
  const onOpenArtifact = vi.fn();
  const content = (next: TaskSummary = displayedTask) => (
    <>
      <Browser search />
      <KanbanTaskDetailContent
        card={next === task ? card : deriveKanbanCards(resourceSummary([next]).epics)[0]}
        mode={mode}
        onOpenArtifact={onOpenArtifact}
      />
    </>
  );
  const view = renderWithProviders(content(), { store });
  return {
    ...view,
    store,
    content,
    onOpenArtifact,
    resources: () => within(screen.getByRole("region", { name: "Task resources" })),
    button: (name: string | RegExp) =>
      within(screen.getByRole("region", { name: "Task resources" })).getByRole("button", { name }),
    refresh: () =>
      fireEvent.click(
        within(screen.getByRole("region", { name: "Task resources" })).getByRole("button", {
          name: "Refresh resources",
        }),
      ),
    state: () => store.getState(),
    dispatch: (action: Parameters<typeof store.dispatch>[0]) =>
      act(() => void store.dispatch(action)),
    enabled: (name: string | RegExp) =>
      waitFor(() =>
        expect(
          within(screen.getByRole("region", { name: "Task resources" })).getByRole("button", {
            name,
          }),
        ).toBeEnabled(),
      ),
  };
}
function hold<T>(
  mock: {
    mockReturnValueOnce(value: Promise<T>): unknown;
    mockReturnValue(value: Promise<T>): unknown;
  },
  once = true,
) {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  if (once) mock.mockReturnValueOnce(promise);
  else mock.mockReturnValue(promise);
  return (value: T) => resolve(value);
}
const appWorktree = /^Reveal app · Worktree/;
const appGit = /^Open app · Worktree.*in Git view/;
const legacy = /^Reveal Legacy content/;
const nextTask = makeTaskSummary({
  id: "T0002",
  path: "/ws/epics/E0001-test/T0002-next",
  kanban: null,
});
beforeEach(() => {
  vi.resetAllMocks();
  installResizeObserverMock();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: scrollIntoView,
  });
  vi.mocked(sourceService.sourceDirectoryMissing).mockResolvedValue(false);
  vi.mocked(workspaceService.workspaceDirectoryMissing).mockResolvedValue(false);
  vi.mocked(sourceService.readSourceCatalog).mockResolvedValue([checkout, primary, other]);
  vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => [
    entry(`${path}/source child`),
  ]);
  vi.mocked(gitService.listAllGitChanges).mockResolvedValue([
    resourceGit(checkout),
    resourceGit(other),
  ]);
  vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) => {
    if (!(path in listings)) throw new Error("Scratch absent");
    return listings[path];
  });
});

describe.each(["kanban", "cockpit"] as const)(
  "%s shared resources with connected browser",
  (mode) => {
    it("omits every confirmed missing card without losing hidden-target refresh or empty-folder recovery", async () => {
      let missing = true;
      vi.mocked(sourceService.readSourceDirectory).mockRejectedValue(new Error("Read failed"));
      vi.mocked(workspaceService.readWorkspaceDirectory).mockRejectedValue(
        new Error("Read failed"),
      );
      vi.mocked(sourceService.sourceDirectoryMissing).mockImplementation(async () => missing);
      vi.mocked(workspaceService.workspaceDirectoryMissing).mockImplementation(async () => missing);
      const view = setup(
        mode,
        makeTaskSummary({ kanban: makeKanbanMetadata({ repositories: [resourceRepo()] }) }),
      );
      const refresh = () => view.refresh();
      await waitFor(() => expect(view.resources().queryAllByRole("listitem")).toHaveLength(0));
      expect(view.resources().queryByText(checkout.path)).not.toBeInTheDocument();
      expect(view.resources().queryByText(scratch)).not.toBeInTheDocument();
      expect(view.resources().queryByRole("group")).not.toBeInTheDocument();
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      expect(view.resources().getByRole("heading", { name: "Task resources" })).toBeVisible();
      let finish!: () => void;
      const pending = new Promise<boolean>((resolve) => {
        finish = () => resolve(false);
      });
      vi.mocked(sourceService.sourceDirectoryMissing).mockReturnValue(pending);
      vi.mocked(workspaceService.workspaceDirectoryMissing).mockReturnValue(pending);
      refresh();
      await waitFor(() => expect(sourceService.sourceDirectoryMissing).toHaveBeenCalledTimes(4));
      expect(view.resources().queryAllByRole("listitem")).toHaveLength(0);
      missing = false;
      await act(async () => finish());
      await waitFor(() => expect(view.resources().getAllByRole("listitem")).toHaveLength(5));
      vi.mocked(sourceService.readSourceDirectory).mockResolvedValue([]);
      vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) => {
        if (path === task.path || path === "/ws/artifacts/E0001") return listings[path];
        return [];
      });
      refresh();
      await waitFor(() => {
        for (const button of view.resources().getAllByRole("button", { name: /^Reveal / }))
          expect(button).toBeEnabled();
      });
      expect(view.resources().getAllByRole("listitem")).toHaveLength(5);
      expect(view.state().workspace.projectSelectedPath).toBeNull();
      expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
    });

    it("retains visible cards during a pending removal check and rejects its late result after task replacement", async () => {
      const view = setup(mode);
      const reveal = () => view.button(legacy);
      await waitFor(() => expect(reveal()).toBeEnabled());
      expect(sourceService.sourceDirectoryMissing).not.toHaveBeenCalled();
      expect(workspaceService.workspaceDirectoryMissing).not.toHaveBeenCalled();
      vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) => {
        if (path === `${task.path}/content`) throw new Error("Removed");
        return listings[path] ?? [];
      });
      let finish = hold(vi.mocked(workspaceService.workspaceDirectoryMissing));
      view.refresh();
      await waitFor(() =>
        expect(workspaceService.workspaceDirectoryMissing).toHaveBeenCalledOnce(),
      );
      expect(reveal()).toBeEnabled();
      await act(async () => finish(true));
      await waitFor(() =>
        expect(
          view.resources().queryByRole("button", { name: /^Reveal Legacy content/ }),
        ).not.toBeInTheDocument(),
      );
      finish = hold(vi.mocked(workspaceService.workspaceDirectoryMissing));
      view.refresh();
      await waitFor(() =>
        expect(workspaceService.workspaceDirectoryMissing).toHaveBeenCalledTimes(2),
      );
      view.dispatch(workspaceLoaded(resourceSummary([nextTask])));
      vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) =>
        path === nextTask.path ? [entry(`${nextTask.path}/content`)] : [],
      );
      view.rerender(view.content(nextTask));
      await waitFor(() => expect(reveal()).toBeEnabled());
      await act(async () => finish(true));
      expect(reveal()).toBeEnabled();
      expect(view.resources().getByText(`${nextTask.path}/content`)).toBeVisible();
      expect(view.resources().queryByText(`${task.path}/content`)).not.toBeInTheDocument();
    });

    it.each([false, "denied"] as const)(
      "keeps failed/unsafe absence observations visible (%s)",
      async (result) => {
        vi.mocked(sourceService.readSourceDirectory).mockRejectedValue(new Error("Read denied"));
        vi.mocked(workspaceService.readWorkspaceDirectory).mockRejectedValue(
          new Error("Read denied"),
        );
        if (result === "denied") {
          vi.mocked(sourceService.sourceDirectoryMissing).mockRejectedValue(
            new Error("Unsafe alias"),
          );
          vi.mocked(workspaceService.workspaceDirectoryMissing).mockRejectedValue(
            new Error("Permission denied"),
          );
        }
        const view = setup(mode);
        await waitFor(() =>
          expect(
            view.resources().getAllByRole("button", { name: /^Reveal / })[0],
          ).toHaveAccessibleDescription(/Read denied/),
        );
        expect(view.resources().getAllByRole("listitem")).toHaveLength(7);
        for (const button of view.resources().getAllByRole("button", { name: /^Reveal / }))
          expect(button).toBeDisabled();
      },
    );

    it("explains every card in linked hints and tooltips without leaking reasons into paths", async () => {
      vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) =>
        path === task.path ? [] : (listings[path] ?? []),
      );
      const finish = hold(vi.mocked(sourceService.readSourceCatalog));
      const view = setup(mode);
      const tooltip = () => screen.getByRole("tooltip");
      const noTooltip = () => expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      const loading = "Loading admitted source catalog…";
      expect(view.button(appWorktree)).toHaveAccessibleDescription(loading);
      expect(
        view
          .resources()
          .getAllByText(loading)
          .every((node) => node.hidden),
      ).toBe(true);
      fireEvent.mouseEnter(view.button(appWorktree).parentElement!);
      expect(tooltip()).toHaveTextContent(loading);
      fireEvent.keyDown(document, { key: "Escape" });
      noTooltip();
      await act(async () => finish([checkout, primary, other]));
      const refresh = view.button("Refresh resources");
      expect(view.resources().getByRole("heading", { name: "Task resources" }).parentElement).toBe(
        refresh.parentElement,
      );
      expect(refresh.parentElement).toHaveClass("task-resource-header");
      const list = view.resources().getByRole("list");
      await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(7));
      for (const row of within(list).getAllByRole("listitem")) {
        expect(row).toHaveClass("kanban-detail-field");
        expect(row.querySelector(".task-resource-label")).toHaveTextContent(/\S/);
        const reveal = within(row).getByRole("button", { name: /^Reveal / });
        const git = within(row).queryByRole("button", { name: /^Open .*in Git view/ });
        const worktree = row
          .querySelector(".task-resource-label")!
          .textContent!.includes("Worktree");
        expect(within(row).getAllByRole("button")).toEqual(worktree ? [git, reveal] : [reveal]);
        if (worktree) expect(git).toHaveAccessibleDescription(/\S/);
        const description = document.getElementById(reveal.getAttribute("aria-describedby")!);
        expect(row).toContainElement(description);
        expect(description).not.toHaveTextContent(/^$/);
      }
      const missing = "This folder is missing or cannot be browsed in Workspace.";
      await waitFor(() => expect(view.button(legacy)).toHaveAccessibleDescription(missing));
      const button = view.button(legacy);
      const row = button.closest("li")!;
      expect(within(row).getByText(missing)).not.toBeVisible();
      expect(row.querySelector("p")).toHaveTextContent(`${task.path}/content`);
      expect(row.querySelector("p")).not.toHaveTextContent(/missing|Unavailable|Error:/);
      const trigger = button.parentElement!;
      expect(trigger).toHaveAttribute("tabindex", "0");
      expect(trigger).toHaveAccessibleDescription(missing);
      fireEvent.mouseEnter(trigger);
      expect(tooltip()).toHaveTextContent(missing);
      fireEvent.keyDown(document, { key: "Escape" });
      noTooltip();
      fireEvent.mouseLeave(trigger);
      act(() => trigger.focus());
      fireEvent.scroll(window);
      fireEvent.resize(window);
      expect(tooltip()).toBeVisible();
      fireEvent.keyDown(trigger, { key: "Enter" });
      fireEvent.click(trigger);
      fireEvent.click(button);
      expect(button).toBeDisabled();
      expect(view.state().workspace.projectSelectedPath).toBeNull();
      fireEvent.keyDown(trigger, { key: "Escape" });
      noTooltip();
      act(() => trigger.blur());
      const headings = view.resources().getAllByText("Worktree", { selector: "strong" });
      expect(headings).toHaveLength(2);
      for (const heading of headings) {
        expect(heading.textContent).toBe("Worktree");
        expect(heading.parentElement).toHaveAccessibleName(/^Worktree details:/);
        act(() => heading.parentElement!.focus());
        for (const text of [/Repository: (app|other)/, "Branch: task", /Checkout:/])
          expect(tooltip()).toHaveTextContent(text);
        fireEvent.keyDown(heading.parentElement!, { key: "Escape" });
        act(() => heading.parentElement!.blur());
      }
      const gitButtons = view.resources().getAllByRole("button", { name: /^Open .*in Git view/ });
      expect(new Set(gitButtons.map((git) => git.getAttribute("aria-label"))).size).toBe(2);
      for (const git of gitButtons) {
        await waitFor(() =>
          expect(git).toHaveAccessibleDescription("No changes for this checkout in Git view."),
        );
        expect(git).toBeDisabled();
        act(() => git.parentElement!.focus());
        expect(tooltip()).toHaveTextContent("No changes for this checkout in Git view.");
        fireEvent.click(git.parentElement!);
        act(() => git.parentElement!.blur());
      }
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
      await view.enabled(/^Reveal app · Primary clone/);
      const reads = vi.mocked(sourceService.readSourceCatalog).mock.calls.length;
      fireEvent.click(refresh);
      await waitFor(() => expect(sourceService.readSourceCatalog).toHaveBeenCalledTimes(reads + 1));
      expect(screen.getByRole("region", { name: "Task resources" })).toContainElement(list);
      act(() => headings[0].parentElement!.focus());
      expect(tooltip()).toBeVisible();
      view.rerender(view.content(nextTask));
      noTooltip();
      act(() =>
        view.resources().getByText("Worktree", { selector: "strong" }).parentElement!.focus(),
      );
      expect(tooltip()).toHaveTextContent("Repository: not recorded");
      expect(tooltip()).toHaveTextContent("Branch: not recorded or uncertain");
      expect(tooltip()).not.toHaveTextContent(checkout.path);
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
    });

    it("reveals only the exact dirty worktree, repeats after collapse, and preserves populated context", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), dirty(other)]);
      const view = setup(mode);
      const button = () => view.button(appGit);
      await waitFor(() => expect(button()).toBeEnabled());
      expect(within(button().closest("li")!).getAllByRole("button")).toEqual([
        button(),
        view.button(appWorktree),
      ]);
      expect(view.resources().getAllByRole("button", { name: /^Open .*in Git view/ })).toHaveLength(
        2,
      );
      expect(scrollIntoView).not.toHaveBeenCalled();
      act(() => {
        view.store.dispatch(gitDiffPathSelected(`${other.path}/change.txt`));
        view.store.dispatch(gitDiffTabOpened({ path: `${other.path}/change.txt` }));
        view.store.dispatch(cockpitRailPanelSet("details"));
      });
      const before = view.state();
      const context = {
        tabs: before.tabs,
        git: before.git,
        selection: before.selection,
        sessions: before.sessions,
        harness: before.harness,
      };
      fireEvent.click(button());
      const target = screen.getAllByRole("button", { name: /^task worktree/ })[0];
      const otherGroup = screen.getAllByRole("button", { name: /^task worktree/ })[1];
      expect(target).toHaveAttribute("aria-expanded", "true");
      expect(otherGroup).toHaveAttribute("aria-expanded", "true");
      expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({
        block: "nearest",
        inline: "nearest",
      });
      expect(scrollIntoView.mock.contexts[0]).toBe(target.closest(".diff-repo-group"));
      expect(view.state().uiPrefs).toMatchObject({
        sidebarView: "diff",
        sidebarHidden: false,
        activeCockpitRailPanel: "details",
      });
      fireEvent.click(target);
      expect(target).toHaveAttribute("aria-expanded", "false");
      view.dispatch(allReposGitStatusRefreshed([dirty(), dirty(other)]));
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(target).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(button());
      expect(target).toHaveAttribute("aria-expanded", "true");
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      const after = view.state();
      expect({
        tabs: after.tabs,
        git: after.git,
        selection: after.selection,
        sessions: after.sessions,
        harness: after.harness,
      }).toEqual(context);
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
      expect(gitService.commitAndPushAll).not.toHaveBeenCalled();
    });

    it("derives Git view availability from current membership and never revives stale requests", async () => {
      const view = setup(mode);
      const git = () => view.button(appGit);
      await view.enabled(appWorktree);
      expect(git()).toBeDisabled();
      expect(git()).toHaveAccessibleDescription("No changes for this checkout in Git view.");
      const reads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      view.dispatch(allReposGitStatusRefreshed([dirty(), dirty(), dirty(other)]));
      expect(git()).toBeDisabled();
      expect(git()).toHaveAccessibleDescription("Conflicting Git view entries for this checkout.");
      fireEvent.click(git());
      view.dispatch(allReposGitStatusRefreshed([dirty(), resourceGit(other)]));
      const button = git();
      expect(button).toBeEnabled();
      act(() => {
        view.store.dispatch(allReposGitStatusRefreshed([resourceGit(checkout), dirty(other)]));
        fireEvent.click(button);
      });
      expect(view.state().uiPrefs.gitRepositoryReveal).toBeNull();
      expect(git()).toBeDisabled();
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(reads);
      view.dispatch(allReposGitStatusLoadFailed("Inventory denied"));
      expect(git()).toBeDisabled();
      expect(git()).toHaveAccessibleDescription("Inventory denied");
      view.dispatch(allReposGitStatusRefreshed([dirty(other)]));
      expect(git()).toBeDisabled();
      expect(git()).toHaveAccessibleDescription(/No admitted worktree/);
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
    });

    it("does not revive a removed, superseded, foreign-workspace or obsolete-task request", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), dirty(other)]);
      const view = setup(mode);
      await view.enabled(appGit);
      const request = { workspaceRoot: "/ws", taskPath: task.path, repoRoot: checkout.path };
      act(() => {
        view.store.dispatch(gitRepositoryRevealed(request));
        view.store.dispatch(allReposGitStatusRefreshed([dirty(other)]));
      });
      view.dispatch(allReposGitStatusRefreshed([dirty(), dirty(other)]));
      act(() => {
        view.store.dispatch(gitRepositoryRevealed(request));
        view.store.dispatch(sidebarViewChanged("tasks"));
      });
      view.dispatch(gitRepositoryRevealed({ ...request, workspaceRoot: "/foreign" }));
      act(() => {
        view.store.dispatch(gitRepositoryRevealed(request));
        view.rerender(view.content(nextTask));
      });
      expect(view.state().uiPrefs.gitRepositoryReveal).toBeNull();
      expect(scrollIntoView).not.toHaveBeenCalled();
      view.dispatch(workspaceLoaded({ ...summary, root: "/replacement", epics: [] }));
      expect(view.resources().getByRole("button", { name: /^Open .*in Git view/ })).toBeDisabled();
    });

    it("keeps Git reveal usable during a pending tree reveal and supersedes that delayed navigation", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty()]);
      const view = setup(mode);
      const button = () => view.button(appGit);
      await waitFor(() => expect(button()).toBeEnabled());
      const finish = hold(vi.mocked(sourceService.readSourceDirectory));
      fireEvent.click(view.button(appWorktree));
      await waitFor(() => expect(view.resources().getByText("Revealing…")).toBeVisible());
      const reveal = view.button(appWorktree);
      expect(reveal).toBeDisabled();
      expect(within(button().closest("li")!).getAllByRole("button")).toEqual([button(), reveal]);
      expect(button()).toBeEnabled();
      fireEvent.click(button());
      await act(async () => finish([]));
      expect(view.state().uiPrefs.sidebarView).toBe("diff");
      expect(view.state().sourceBrowser.selected).toBeNull();
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it("does not navigate on read; reveals each resource kind with visible contents and preserves displayed context", async () => {
      const view = setup(mode);
      const state = view.state();
      const context = {
        tabs: state.tabs,
        selection: state.selection,
        sessions: state.sessions,
        harness: state.harness,
        panel: state.uiPrefs.activeCockpitRailPanel,
      };
      const worktreeButton = () => view.button(appWorktree);
      await waitFor(() => expect(worktreeButton()).toBeEnabled());
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
      expect(view.state().sourceBrowser.selected).toBeNull();
      expect(view.button(/^Reveal other · Worktree/)).toBeEnabled();
      expect(view.button(/^Reveal other · Primary clone/)).toBeDisabled();
      for (const [label, target] of [
        [/^Reveal app · Worktree/, checkout.path],
        [/^Reveal app · Primary clone/, primary.path],
      ] as const) {
        fireEvent.click(view.button(label));
        await waitFor(() => expect(view.state().sourceBrowser.selected).toBe(target));
        expect(view.state().uiPrefs).toMatchObject({
          sidebarHidden: false,
          sidebarView: "project",
          filesSubtab: "sources",
        });
        const pane = screen.getByRole("tabpanel", { name: "Sources" });
        expect(within(pane).getAllByText("source child").length).toBeGreaterThan(0);
        expect(view.state().sourceBrowser.expanded).toContain(target);
      }
      fireEvent.click(view.button(/^Reveal Scratch/));
      await waitFor(() => expect(view.state().workspace.projectSelectedPath).toBe(scratch));
      expect(view.state().sourceBrowser.expanded).not.toContain("pivan:sources");
      expect(view.state().uiPrefs.filesSubtab).toBe("workspace");
      expect(
        within(screen.getByRole("tabpanel", { name: "Workspace" })).getByText("smoke.log"),
      ).toBeVisible();
      const after = view.state();
      expect({
        tabs: after.tabs,
        selection: after.selection,
        sessions: after.sessions,
        harness: after.harness,
        panel: after.uiPrefs.activeCockpitRailPanel,
      }).toEqual(context);
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Checklist" }));
      expect(view.onOpenArtifact).toHaveBeenCalledWith(task, "checklist.md");
    });
    it("reveals empty Artifacts and populated Legacy content in Workspace without changing populated context", async () => {
      const view = setup(mode);
      await waitFor(() => expect(view.state().git.inventory.phase).toBe("ready"));
      act(() => {
        view.store.dispatch(gitDiffPathSelected(`${other.path}/change.txt`));
        view.store.dispatch(gitDiffTabOpened({ path: `${other.path}/change.txt` }));
        view.store.dispatch(cockpitRailPanelSet("details"));
      });
      const before = view.state();
      for (const [role, path] of [
        ["Artifacts", "/ws/artifacts/E0001/T0001"],
        ["Legacy content", `${task.path}/content`],
      ]) {
        const button = view
          .resources()
          .getByRole("button", { name: `Reveal ${role} in Workspace: ${path}` });
        await waitFor(() => expect(button).toBeEnabled());
        expect(
          view.resources().queryByRole("button", { name: new RegExp(`Open ${role}.*Git view`) }),
        ).not.toBeInTheDocument();
        fireEvent.click(button);
        await waitFor(() => expect(view.state().workspace.projectSelectedPath).toBe(path));
        expect(view.state().workspace.expandedPaths).toContain(path);
        expect(view.state().uiPrefs).toMatchObject({
          sidebarHidden: false,
          sidebarView: "project",
          filesSubtab: "workspace",
          activeCockpitRailPanel: "details",
        });
        expect(screen.queryByPlaceholderText("Search files…")).not.toBeInTheDocument();
      }
      expect(
        within(screen.getByRole("tabpanel", { name: "Workspace" })).getByText("input.md"),
      ).toBeVisible();
      const after = view.state();
      for (const key of ["tabs", "selection", "sessions", "harness", "git"] as const)
        expect(after[key]).toEqual(before[key]);
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
      expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      expect(workspaceService.createWorkspaceFile).not.toHaveBeenCalled();
    });
    it("keeps local availability independent of absent repository records and an unsettled catalog", async () => {
      const finish = hold(vi.mocked(sourceService.readSourceCatalog), false);
      const view = setup(mode, { ...task, kanban: null });
      expect(view.button("Reveal Worktree in Sources")).toBeDisabled();
      for (const role of ["Scratch", "Artifacts", "Legacy content"])
        await waitFor(() =>
          expect(
            view
              .resources()
              .getByRole("button", { name: new RegExp(`^Reveal ${role} in Workspace`) }),
          ).toBeEnabled(),
        );
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
      expect(view.button("Refresh resources")).toBeEnabled();
      await act(async () => finish([]));
    });
    it("does not hold local rows behind a pending source checkout read", async () => {
      const finish = hold(vi.mocked(sourceService.readSourceDirectory), false);
      const view = setup(mode);
      await view.enabled(/^Reveal Artifacts in Workspace/);
      expect(view.button(/^Reveal app · Primary clone/)).toBeDisabled();
      await act(async () => finish([]));
    });
    it.each(["Artifacts", "Legacy content"])(
      "disables an aliased or non-directory %s before reveal",
      async (role) => {
        const path = role === "Artifacts" ? "/ws/artifacts/E0001/T0001" : `${task.path}/content`;
        const parent = path.slice(0, path.lastIndexOf("/"));
        vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (requested) => {
          if (requested === parent) return [entry(path, false)];
          return listings[requested] ?? [];
        });
        const view = setup(mode);
        const button = () =>
          view
            .resources()
            .getByRole("button", { name: new RegExp(`^Reveal ${role} in Workspace`) });
        await waitFor(() =>
          expect(button()).toHaveAccessibleDescription(/missing or cannot be browsed/),
        );
        expect(button()).toBeDisabled();
        expect(view.state().workspace.projectSelectedPath).toBeNull();
        expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      },
    );
    it.each(["Artifacts", "Legacy content"])(
      "refreshes %s independently after missing/unsafe/file/unreadable errors and creation/removal",
      async (role) => {
        const path = role === "Artifacts" ? "/ws/artifacts/E0001/T0001" : `${task.path}/content`;
        let failure: string | null = "Directory missing";
        vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (requested) => {
          if (requested === path && failure) throw new Error(failure);
          return listings[requested] ?? [];
        });
        const view = setup(mode);
        const button = () =>
          view
            .resources()
            .getByRole("button", { name: new RegExp(`^Reveal ${role} in Workspace`) });
        const refresh = async () => {
          await view.enabled("Refresh resources");
          view.refresh();
        };
        for (const reason of [
          "Directory missing",
          "Path is outside workspace root",
          "Not a directory",
          "Permission denied",
        ]) {
          failure = reason;
          await refresh();
          await waitFor(() => expect(button()).toHaveAccessibleDescription(new RegExp(reason)));
          expect(button()).toBeDisabled();
          const adjacent = role === "Artifacts" ? "Legacy content" : "Artifacts";
          await waitFor(() =>
            expect(
              view
                .resources()
                .getByRole("button", { name: new RegExp(`^Reveal ${adjacent} in Workspace`) }),
            ).toBeEnabled(),
          );
        }
        failure = null;
        await refresh();
        await waitFor(() => expect(button()).toBeEnabled());
        failure = "Deleted after availability";
        fireEvent.click(button());
        await waitFor(() =>
          expect(button()).toHaveAccessibleDescription(/Reveal failed.*Deleted after availability/),
        );
        expect(view.state().workspace.projectSelectedPath).toBeNull();
        expect(view.state().uiPrefs.sidebarHidden).toBe(true);
        failure = null;
        await refresh();
        await waitFor(() => expect(button()).toBeEnabled());
        expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      },
    );
    it.each([
      ["Legacy content", "task"],
      ["Legacy content", "workspace"],
      ["Legacy content", "intent"],
      ["app worktree", "task"],
      ["app worktree", "intent"],
    ] as const)("drops a pending %s reveal after a %s change", async (target, change) => {
      const view = setup(mode);
      const local = target === "Legacy content";
      const name = local ? /^Reveal Legacy content in Workspace/ : appWorktree;
      await view.enabled(name);
      const finish = hold(
        vi.mocked(
          local ? workspaceService.readWorkspaceDirectory : sourceService.readSourceDirectory,
        ),
      );
      fireEvent.click(view.button(name));
      await waitFor(() => expect(view.resources().getByText("Revealing…")).toBeVisible());
      if (!local)
        await vi.waitFor(() => expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(4));
      if (change === "task") view.rerender(view.content(nextTask));
      if (change === "workspace")
        view.dispatch(workspaceLoaded({ ...summary, root: "/other", epics: [] }));
      if (change === "intent") view.dispatch(sidebarViewChanged("tasks"));
      await act(async () => finish(local ? listings["/ws"] : []));
      expect(view.state().workspace.projectSelectedPath).toBeNull();
      expect(view.state().sourceBrowser.selected).toBeNull();
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
      if (!local && change === "intent") {
        await waitFor(() =>
          expect(view.resources().getByRole("status")).toHaveTextContent(/Browsing intent changed/),
        );
        expect(view.state().uiPrefs.sidebarView).toBe("tasks");
      }
      if (!local && change === "task") {
        const reason = "No task repository metadata recorded.";
        expect(view.button("Reveal Worktree in Sources")).toHaveAccessibleDescription(reason);
        expect(
          view
            .resources()
            .getAllByText(reason)
            .every((node) => node.hidden),
        ).toBe(true);
      }
    });
    it("retains exact rows and controls through delayed unchanged refresh without a second inspection sweep", async () => {
      const view = setup(mode);
      const reveal = () => view.button(appWorktree);
      await waitFor(() => expect(reveal()).toBeEnabled());
      const button = reveal();
      const row = button.closest("li")!;
      const details = within(row).getByRole("group", { name: /^Worktree details/ });
      act(() => details.focus());
      const localReads = vi.mocked(workspaceService.readWorkspaceDirectory).mock.calls.length;
      const sourceReads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      const finish = hold(vi.mocked(sourceService.readSourceCatalog));
      view.refresh();
      view.dispatch(gitInventoryLoadStarted());
      expect(reveal()).toBe(button);
      expect(button.closest("li")).toBe(row);
      expect(within(row).getByText(checkout.path)).toBeVisible();
      expect(button).toBeEnabled();
      expect(button).toHaveAccessibleDescription("Reveal this folder in the file tree.");
      expect(within(row).getByRole("group", { name: /^Worktree details/ })).toBe(details);
      expect(details).toHaveFocus();
      await act(async () => {});
      expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledTimes(localReads + 5);
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(sourceReads + 3);
      await act(async () => finish([checkout, primary, other]));
      act(() =>
        view.store.dispatch(
          allReposGitStatusRefreshed([resourceGit(checkout), resourceGit(other)]),
        ),
      );
      await waitFor(() => expect(button).toBeEnabled());
      expect(reveal()).toBe(button);
      expect(details).toHaveFocus();
      expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledTimes(localReads + 5);
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(sourceReads + 3);
      expect(view.state().sourceBrowser.selected).toBeNull();
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
    });

    it("reuses unchanged targets across repeated catalog/Git cycles and PR/CI-only metadata", async () => {
      const view = setup(mode);
      const button = () => view.button(appWorktree);
      await waitFor(() => expect(button()).toBeEnabled());
      const original = button();
      const sourceReads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      const localReads = vi.mocked(workspaceService.readWorkspaceDirectory).mock.calls.length;
      const catalogReads = vi.mocked(sourceService.readSourceCatalog).mock.calls.length;
      fireEvent.focus(window);
      await act(async () => {});
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(sourceReads);
      expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledTimes(localReads);
      expect(sourceService.readSourceCatalog).toHaveBeenCalledTimes(catalogReads);
      const updated = makeTaskSummary({
        ...task,
        kanban: makeKanbanMetadata({
          repositories: [
            {
              ...resourceRepo(),
              pullRequests: [
                {
                  number: 42,
                  url: "https://example.test/pr/42",
                  state: "open",
                  ci: "pending",
                  taskLink: task.path,
                },
              ],
            },
            resourceRepo("other"),
          ],
        }),
      });
      view.rerender(view.content(updated));
      await act(async () => {});
      expect(sourceService.readSourceCatalog).toHaveBeenCalledTimes(catalogReads);
      for (let cycle = 0; cycle < 3; cycle++) {
        const finish = hold(vi.mocked(sourceService.readSourceCatalog));
        act(() => {
          void view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
          view.store.dispatch(gitInventoryLoadStarted());
        });
        expect(button()).toBe(original);
        expect(button()).toBeEnabled();
        expect(view.button(legacy)).toBeEnabled();
        await act(async () => finish([checkout, primary, other]));
        view.dispatch(allReposGitStatusRefreshed([dirty(), resourceGit(other)]));
        await waitFor(() => expect(original).toBeEnabled());
      }
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(sourceReads);
      expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledTimes(localReads);
      expect(view.state().sourceBrowser.selected).toBeNull();
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
    });

    it("performs Git and freshly validated Reveal while catalog, inventory and shallow replacements are pending", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), resourceGit(other)]);
      const view = setup(mode);
      const reveal = () => view.button(appWorktree);
      const git = () => view.button(appGit);
      await waitFor(() => expect(git()).toBeEnabled());
      const original = reveal();
      let finishCatalog!: (catalog: sourceService.SourceCheckout[]) => void;
      let finishInventory!: (statuses: ReturnType<typeof dirty>[]) => void;
      let finishDirectory!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceCatalog).mockReturnValueOnce(
        new Promise((resolve) => {
          finishCatalog = resolve;
        }),
      );
      vi.mocked(gitService.listAllGitChanges).mockReturnValueOnce(
        new Promise((resolve) => {
          finishInventory = resolve;
        }),
      );
      let holdDirectory = true;
      vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => {
        if (path === checkout.path && holdDirectory) {
          holdDirectory = false;
          return new Promise((resolve) => {
            finishDirectory = resolve;
          });
        }
        return [entry(`${path}/source child`)];
      });
      view.refresh();
      try {
        expect(reveal()).toBe(original);
        expect(reveal()).toBeEnabled();
        expect(git()).toBeEnabled();
        fireEvent.click(git());
        expect(view.state().uiPrefs.gitRepositoryReveal?.repoRoot).toBe(checkout.path);
        fireEvent.click(reveal());
        await waitFor(() => expect(view.state().sourceBrowser.selected).toBe(checkout.path));
        expect(view.state().uiPrefs.filesSubtab).toBe("sources");
      } finally {
        await act(async () => {
          finishCatalog([checkout, primary, other]);
          finishInventory([dirty(), resourceGit(other)]);
          finishDirectory([]);
        });
      }
      expect(reveal()).toBeEnabled();
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
    });

    it.each(["catalog", "inventory", "directory"] as const)(
      "does not mistake a pending %s retry for recovery from a completed error",
      async (surface) => {
        vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), resourceGit(other)]);
        const view = setup(mode);
        const reveal = () => view.button(appWorktree);
        const git = () => view.button(appGit);
        const refresh = () => view.refresh();
        await waitFor(() => expect(git()).toBeEnabled());
        if (surface === "catalog")
          vi.mocked(sourceService.readSourceCatalog).mockRejectedValueOnce(
            new Error("Check denied"),
          );
        if (surface === "inventory")
          vi.mocked(gitService.listAllGitChanges).mockRejectedValueOnce(new Error("Check denied"));
        if (surface === "directory")
          vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => {
            if (path === checkout.path) throw new Error("Check denied");
            return [];
          });
        refresh();
        await waitFor(() => expect(reveal()).toHaveAccessibleDescription(/Check denied/));
        let finish!: () => void;
        if (surface === "catalog")
          vi.mocked(sourceService.readSourceCatalog).mockReturnValueOnce(
            new Promise((resolve) => {
              finish = () => resolve([checkout, primary, other]);
            }),
          );
        if (surface === "inventory")
          vi.mocked(gitService.listAllGitChanges).mockReturnValueOnce(
            new Promise((resolve) => {
              finish = () => resolve([dirty(), resourceGit(other)]);
            }),
          );
        if (surface === "directory")
          vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => {
            if (path === checkout.path)
              return new Promise((resolve) => {
                finish = () => resolve([]);
              });
            return [];
          });
        refresh();
        try {
          expect(reveal()).toBeDisabled();
          expect(git()).toBeDisabled();
          expect(reveal()).toHaveAccessibleDescription(/Check denied/);
          fireEvent.click(git());
          expect(view.state().uiPrefs.sidebarHidden).toBe(true);
          await waitFor(() => expect(finish).toBeDefined());
        } finally {
          await act(async () => finish());
        }
        await waitFor(() => expect(git()).toBeEnabled());
        expect(reveal()).toBeEnabled();
      },
    );

    it("rechecks on actual Details reopen and task identity change without reusing another task observation", async () => {
      const view = setup(mode);
      await view.enabled(legacy);
      const reads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      const catalogs = vi.mocked(sourceService.readSourceCatalog).mock.calls.length;
      view.rerender(<Browser />);
      view.rerender(view.content());
      await waitFor(() =>
        expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(reads + 3),
      );
      expect(sourceService.readSourceCatalog).toHaveBeenCalledTimes(catalogs + 1);
      const next = makeTaskSummary({
        ...task,
        id: "T0002",
        path: "/ws/epics/E0001-test/T0002-next",
      });
      view.dispatch(workspaceLoaded(resourceSummary([task, next])));
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => {
        if (path === checkout.path)
          return new Promise((resolve) => {
            finish = resolve;
          });
        return [];
      });
      view.rerender(view.content(next));
      const reveal = view.button(appWorktree);
      expect(reveal).toBeDisabled();
      try {
        await waitFor(() => expect(finish).toBeDefined());
        expect(reveal).toHaveAccessibleDescription(/Checking directory/);
      } finally {
        await act(async () => finish([]));
      }
      expect(reveal).toBeEnabled();
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
    });

    it("retains unavailable display on refresh failures, recovers explicitly and discards authoritative removal/branch replacement", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), resourceGit(other)]);
      const view = setup(mode);
      const button = () => view.button(appWorktree);
      const git = () => view.button(appGit);
      await waitFor(() => expect(git()).toBeEnabled());
      const original = button();
      const row = original.closest("li")!;
      let fail!: (error: Error) => void;
      vi.mocked(sourceService.readSourceCatalog).mockReturnValueOnce(
        new Promise((_, reject) => {
          fail = reject;
        }),
      );
      view.refresh();
      await act(async () => fail(new Error("Catalog denied")));
      expect(button()).toBe(original);
      expect(within(row).getByText(checkout.path)).toBeVisible();
      expect(original).toHaveAccessibleDescription(/Catalog denied/);
      expect(git()).toBeDisabled();
      fireEvent.click(git());
      expect(view.state().uiPrefs.sidebarHidden).toBe(true);
      view.refresh();
      await waitFor(() => expect(git()).toBeEnabled());
      view.dispatch(allReposGitStatusLoadFailed("Inventory denied"));
      expect(button()).toBe(original);
      expect(original).toHaveAccessibleDescription(/Inventory denied/);
      expect(git()).toBeDisabled();
      act(() =>
        view.store.dispatch(
          allReposGitStatusRefreshed([
            resourceGit(checkout, { branch: "replacement" }),
            resourceGit(other),
          ]),
        ),
      );
      expect(button()).not.toBe(original);
      expect(button()).toBeDisabled();
      expect(view.resources().queryByText(checkout.path)).not.toBeInTheDocument();
      view.dispatch(allReposGitStatusRefreshed([dirty(), resourceGit(other)]));
      await waitFor(() => expect(git()).toBeEnabled());
      vi.mocked(sourceService.readSourceCatalog).mockResolvedValueOnce([]);
      await act(async () => {
        await view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
      });
      expect(button()).toBeDisabled();
      expect(view.resources().queryByText(checkout.path)).not.toBeInTheDocument();
      expect(view.button(legacy)).toBeEnabled();
    });

    it("rejects a late shallow result after the catalog replaces its target", async () => {
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => {
        if (path === checkout.path)
          return new Promise((resolve) => {
            finish = resolve;
          });
        return [];
      });
      const view = setup(mode);
      await waitFor(() => expect(finish).toBeDefined());
      const replacement = resourceCheckout("app", "worktree", "replacement");
      vi.mocked(sourceService.readSourceCatalog).mockResolvedValueOnce([
        replacement,
        primary,
        other,
      ]);
      act(() =>
        view.store.dispatch(
          allReposGitStatusRefreshed([resourceGit(replacement), resourceGit(other)]),
        ),
      );
      await act(async () => {
        await view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
      });
      await act(async () => finish([]));
      expect(view.resources().queryByText(checkout.path)).not.toBeInTheDocument();
      expect(view.resources().getByText(replacement.path)).toBeVisible();
      expect(
        view
          .resources()
          .getByRole("button", { name: new RegExp(`^Reveal app · Worktree.*${replacement.path}`) }),
      ).toBeEnabled();
      expect(view.state().sourceBrowser.selected).toBeNull();
    });

    it("keeps directory IO bounded across unrelated dirty Git facts", async () => {
      const view = setup(mode);
      await view.enabled(appWorktree);
      const reads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      const scratchReads = vi.mocked(workspaceService.readWorkspaceDirectory).mock.calls.length;
      for (let index = 0; index < 5; index++)
        act(() =>
          view.store.dispatch(
            allReposGitStatusRefreshed([
              resourceGit(checkout, {
                files: [
                  {
                    path: `${checkout.path}/changed-${index}`,
                    repoRelativePath: `changed-${index}`,
                    status: "M",
                  },
                ],
              }),
              resourceGit(other),
            ]),
          ),
        );
      await act(async () => {});
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(reads);
      expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledTimes(scratchReads);
      expect(view.state().sourceBrowser.selected).toBeNull();
    });
    it("shows catalog failure without claiming stale source rows available", async () => {
      vi.mocked(sourceService.readSourceCatalog).mockRejectedValueOnce(new Error("Catalog denied"));
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getAllByText(/source catalog could not be checked.*Catalog denied/)
            .length,
        ).toBeGreaterThan(0),
      );
      expect(view.button(appWorktree)).toBeDisabled();
      expect(view.button(appGit)).toBeDisabled();
      expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
    });
    it("rejects obsolete shallow availability results after a workspace switch", async () => {
      const finish = hold(vi.mocked(workspaceService.readWorkspaceDirectory));
      const view = setup(mode);
      await vi.waitFor(() =>
        expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledWith(scratch),
      );
      view.dispatch(workspaceLoaded({ ...summary, root: "/other", epics: [] }));
      await act(async () => finish([]));
      expect(view.button(/^Reveal Scratch/)).toBeDisabled();
      expect(view.button(/^Reveal Scratch/)).toHaveAccessibleDescription(
        "Canonical task scratch identity unavailable.",
      );
      expect(
        view.resources().getByText("Canonical task scratch identity unavailable."),
      ).not.toBeVisible();
      expect(view.state().workspace.projectSelectedPath).toBeNull();
    });
    it("shows shallow read failures and missing scratch disabled without creation/fallback", async () => {
      vi.mocked(sourceService.readSourceDirectory).mockRejectedValue(new Error("Checkout removed"));
      vi.mocked(workspaceService.readWorkspaceDirectory).mockRejectedValue(
        new Error("Scratch expired"),
      );
      const view = setup(mode);
      await waitFor(() =>
        expect(view.button(/^Reveal Scratch/)).toHaveAccessibleDescription(/Scratch expired/),
      );
      expect(view.button(/^Reveal Scratch/)).toBeDisabled();
      expect(view.button(appWorktree)).toBeDisabled();
      expect(view.state().sourceBrowser.selected).toBeNull();
      expect(view.state().workspace.projectSelectedPath).toBeNull();
      expect(view.button(appGit)).toBeDisabled();
      expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      expect(workspaceService.createWorkspaceFile).not.toHaveBeenCalled();
      expect(sourceService.createSourceEntry).not.toHaveBeenCalled();
    });
    it("retains a meaningful reveal error after deletion between display and click", async () => {
      const view = setup(mode);
      const button = () => view.button(appWorktree);
      await waitFor(() => expect(button()).toBeEnabled());
      vi.mocked(sourceService.readSourceDirectory).mockRejectedValueOnce(new Error("Path deleted"));
      fireEvent.click(button());
      await waitFor(() =>
        expect(view.resources().getByRole("status")).toHaveTextContent(
          /Reveal failed.*Path deleted/,
        ),
      );
      expect(button()).toBeDisabled();
      expect(view.state().sourceBrowser.selected).toBeNull();
    });
  },
);

describe.each(["kanban", "cockpit"] as const)("%s same-repository allocations (T1793)", (mode) => {
  const allocA = resourceCheckout("app", "worktree", "alloc-a");
  const allocB = resourceCheckout("app", "worktree", "alloc-b");
  const repoA = { ...resourceRepo("app", "task/allocation-a"), baseBranch: "main" };
  const repoB = { ...resourceRepo("app", "task/allocation-b"), baseBranch: "release" };
  const gitA = (files = 0) =>
    resourceGit(allocA, {
      branch: "task/allocation-a",
      files: Array.from({ length: files }, (_, i) => ({
        path: `${allocA.path}/same${i}.txt`,
        repoRelativePath: `same${i}.txt`,
        status: "M",
      })),
    });
  const gitB = (files = 0) =>
    resourceGit(allocB, {
      branch: "task/allocation-b",
      files: Array.from({ length: files }, (_, i) => ({
        path: `${allocB.path}/same${i}.txt`,
        repoRelativePath: `same${i}.txt`,
        status: "M",
      })),
    });
  const allocationTask = makeTaskSummary({
    kanban: makeKanbanMetadata({ repositories: [repoA, repoB] }),
  });
  const setupAllocations = (repositories = [repoA, repoB]) => {
    const displayed = { ...allocationTask, kanban: makeKanbanMetadata({ repositories }) };
    return setup(mode, displayed);
  };
  beforeEach(() => {
    vi.mocked(sourceService.readSourceCatalog).mockResolvedValue([primary, allocA, allocB]);
    vi.mocked(gitService.listAllGitChanges).mockResolvedValue([gitA(1), gitB(2)]);
  });

  it("shows one primary and independently resolved worktrees with visible branch identity", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = setupAllocations();
    const revealA = () => view.button(/^Reveal app · Worktree · task\/allocation-a/);
    const revealB = () => view.button(/^Reveal app · Worktree · task\/allocation-b/);
    await waitFor(() => expect(revealA()).toBeEnabled());
    await waitFor(() => expect(revealB()).toBeEnabled());
    expect(
      view.resources().getAllByRole("button", { name: /^Reveal app · Primary clone/ }),
    ).toHaveLength(1);
    expect(view.resources().queryByText(/Conflicting task repository records/)).toBeNull();
    const cardA = revealA().closest("li")!;
    const cardB = revealB().closest("li")!;
    expect(within(cardA).getByText(allocA.path)).toBeVisible();
    expect(within(cardB).getByText(allocB.path)).toBeVisible();
    expect(within(cardA).getByText("task/allocation-a")).toBeVisible();
    expect(within(cardB).getByText("task/allocation-b")).toBeVisible();
    const gitButtons = view.resources().getAllByRole("button", { name: /^Open .*in Git view/ });
    expect(gitButtons).toHaveLength(2);
    await waitFor(() => gitButtons.forEach((button) => expect(button).toBeEnabled()));
    fireEvent.click(within(cardB).getByRole("button", { name: /in Git view/ }));
    expect(view.state().uiPrefs.gitRepositoryReveal).toMatchObject({
      repoRoot: allocB.path,
    });
    fireEvent.click(within(cardA).getByRole("button", { name: /in Git view/ }));
    expect(view.state().uiPrefs.gitRepositoryReveal).toMatchObject({
      repoRoot: allocA.path,
    });
    expect(errors.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });

  it("keeps the valid allocation usable and never rebinds a missing sibling", async () => {
    vi.mocked(sourceService.readSourceCatalog).mockResolvedValue([primary, allocA]);
    vi.mocked(gitService.listAllGitChanges).mockResolvedValue([gitA(1)]);
    const view = setupAllocations();
    const revealA = () => view.button(/^Reveal app · Worktree · task\/allocation-a/);
    await waitFor(() => expect(revealA()).toBeEnabled());
    const revealB = view.button(/^Reveal app · Worktree · task\/allocation-b in Sources$/);
    expect(revealB).toBeDisabled();
    expect(revealB).toHaveAccessibleDescription(/No admitted worktree/);
    expect(within(revealB.closest("li")!).queryByText(allocA.path)).toBeNull();
  });

  it("attributes branch, base and PR context per allocation with stable reordered identity", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const withPrs = [
      {
        ...repoA,
        pullRequests: [
          {
            number: 11,
            url: "https://example.test/pull/11",
            state: "OPEN",
            ci: "green",
            taskLink: null,
          },
        ],
      },
      {
        ...repoB,
        pullRequests: [{ number: null, url: null, state: null, ci: null, taskLink: null }],
      },
    ];
    const view = setupAllocations(withPrs);
    const context = () => screen.getByRole("list", { name: "Repository branch context" });
    const records = () => within(context()).getAllByRole("listitem");
    expect(records()).toHaveLength(2);
    expect(records()[0]).toHaveTextContent(/^app · task\/allocation-a/);
    expect(records()[0]).toHaveTextContent("base main · 1 PR");
    expect(records()[1]).toHaveTextContent(/^app · task\/allocation-b/);
    expect(records()[1]).toHaveTextContent("base release · 1 PR");
    const evidence = within(screen.getByRole("list", { name: "Repository PR and CI evidence" }));
    expect(
      evidence.getAllByRole("listitem").map((item) => item.querySelector("strong")!.textContent),
    ).toEqual(["app · task/allocation-a · #11", "app · task/allocation-b · PR 1"]);
    const first = records()[0];
    view.rerender(
      view.content({
        ...allocationTask,
        kanban: makeKanbanMetadata({ repositories: [...withPrs].reverse() }),
      }),
    );
    expect(records()[1]).toBe(first);
    expect(records()[1]).toHaveTextContent("task/allocation-a");
    expect(errors.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });

  it("shows each allocation's own observation in one list without summary boxes", async () => {
    setupAllocations();
    const context = () =>
      within(screen.getByRole("region", { name: "Workspace and branch context" }));
    const entries = () =>
      within(context().getByRole("list", { name: "Repository branch context" })).getAllByRole(
        "listitem",
      );
    await waitFor(() => expect(entries()[0]).toHaveTextContent("1 dirty file"));
    expect(entries()[0]).toHaveTextContent("app · task/allocation-a");
    expect(entries()[0]).toHaveTextContent("base main");
    expect(entries()[1]).toHaveTextContent("app · task/allocation-b");
    expect(entries()[1]).toHaveTextContent("base release");
    expect(entries()[1]).toHaveTextContent("2 dirty files");
    for (const gone of ["Working tree", "Coverage", "Git root", "Branch confidence"]) {
      expect(context().queryByText(gone, { selector: "dt" })).toBeNull();
    }
    expect(context().queryByRole("list", { name: "Working tree by allocation" })).toBeNull();
    expect(screen.queryByText("Review and branch context")).toBeNull();
    vi.mocked(gitService.listAllGitChanges).mockResolvedValue([gitA(0)]);
    fireEvent.click(context().getByRole("button", { name: "Refresh workspace Git context" }));
    await waitFor(() => expect(entries()[0]).toHaveTextContent("Working tree clean"));
    expect(entries()[1]).toHaveTextContent("Task worktree unavailable");
    expect(entries()[1]).not.toHaveTextContent(/clean|dirty/);
  });
});
