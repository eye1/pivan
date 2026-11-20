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
const scratch = "/ws/tmp/E0001/T0001";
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
  "/ws": [entry("/ws/tmp"), entry("/ws/artifacts"), entry("/ws/epics")],
  "/ws/artifacts": [entry("/ws/artifacts/E0001")],
  "/ws/artifacts/E0001": [entry("/ws/artifacts/E0001/T0001")],
  "/ws/artifacts/E0001/T0001": [],
  "/ws/epics": [entry("/ws/epics/E0001-test")],
  "/ws/epics/E0001-test": [entry("/ws/epics/E0001-test/T0001-test")],
  "/ws/epics/E0001-test/T0001-test": [entry("/ws/epics/E0001-test/T0001-test/content")],
  "/ws/epics/E0001-test/T0001-test/content": [
    entry("/ws/epics/E0001-test/T0001-test/content/input.md", false),
  ],
  "/ws/tmp": [entry("/ws/tmp/E0001")],
  "/ws/tmp/E0001": [entry(scratch)],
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
  };
}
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
      const refresh = () =>
        fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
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
      // Positive readable empty folders restore actions, not just the card shell.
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
      expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
      expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
    });

    it("retains visible cards during a pending removal check and rejects its late result after task replacement", async () => {
      const view = setup(mode);
      const reveal = () => view.resources().getByRole("button", { name: /^Reveal Legacy content/ });
      await waitFor(() => expect(reveal()).toBeEnabled());
      expect(sourceService.sourceDirectoryMissing).not.toHaveBeenCalled();
      expect(workspaceService.workspaceDirectoryMissing).not.toHaveBeenCalled();
      vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) => {
        if (path === `${task.path}/content`) throw new Error("Removed");
        return listings[path] ?? [];
      });
      let finish!: (missing: boolean) => void;
      vi.mocked(workspaceService.workspaceDirectoryMissing).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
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
      // A second hidden-target recheck must not hide the replacement task.
      vi.mocked(workspaceService.workspaceDirectoryMissing).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
      await waitFor(() =>
        expect(workspaceService.workspaceDirectoryMissing).toHaveBeenCalledTimes(2),
      );
      const next = makeTaskSummary({
        id: "T0002",
        path: "/ws/epics/E0001-test/T0002-next",
        kanban: null,
      });
      act(() => view.store.dispatch(workspaceLoaded(resourceSummary([next]))));
      vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) =>
        path === next.path ? [entry(`${next.path}/content`)] : [],
      );
      view.rerender(view.content(next));
      await waitFor(() => expect(reveal()).toBeEnabled());
      await act(async () => finish(true));
      expect(reveal()).toBeEnabled();
      expect(view.resources().getByText(`${next.path}/content`)).toBeVisible();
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

    it("keeps Reveal last after optional Git in every Details card with intact descriptions and header refresh", async () => {
      const view = setup(mode);
      const resources = screen.getByRole("region", { name: "Task resources" });
      const heading = view.resources().getByRole("heading", { name: "Task resources" });
      const refresh = view.resources().getByRole("button", { name: "Refresh resources" });
      expect(heading.parentElement).toBe(refresh.parentElement);
      expect(refresh.parentElement).toHaveClass("task-resource-header");
      const list = view.resources().getByRole("list");
      await waitFor(() => expect(within(list).getAllByRole("listitem")).toHaveLength(7));
      const rows = within(list).getAllByRole("listitem");
      for (const row of rows) {
        expect(row).toHaveClass("kanban-detail-field");
        expect(row.querySelector(".task-resource-label")).toHaveTextContent(/\S/);
        const reveal = within(row).getByRole("button", { name: /^Reveal / });
        const git = within(row).queryByRole("button", { name: /^Open .*in Git view/ });
        const actions = within(row).getAllByRole("button");
        if (row.querySelector(".task-resource-label")!.textContent!.includes("Worktree")) {
          expect(git).toBeInTheDocument();
          expect(actions).toEqual([git, reveal]);
          expect(git).toHaveAccessibleDescription(/\S/);
        } else {
          expect(git).not.toBeInTheDocument();
          expect(actions).toEqual([reveal]);
        }
        const description = document.getElementById(reveal.getAttribute("aria-describedby")!);
        expect(row).toContainElement(description);
        expect(description).not.toHaveTextContent(/^$/);
      }
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Primary clone/ }),
        ).toBeEnabled(),
      );
      const reads = vi.mocked(sourceService.readSourceCatalog).mock.calls.length;
      fireEvent.click(refresh);
      await waitFor(() => expect(sourceService.readSourceCatalog).toHaveBeenCalledTimes(reads + 1));
      expect(resources).toContainElement(list);
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
    });

    it("keeps passive reasons out of paths and explains disabled actions on hover and keyboard focus", async () => {
      vi.mocked(workspaceService.readWorkspaceDirectory).mockImplementation(async (path) => {
        if (path === task.path) return [];
        return listings[path] ?? [];
      });
      const view = setup(mode);
      const contentButton = () =>
        view.resources().getByRole("button", { name: /^Reveal Legacy content/ });
      await waitFor(() =>
        expect(contentButton()).toHaveAccessibleDescription(
          "This folder is missing or cannot be browsed in Workspace.",
        ),
      );
      const button = contentButton();
      const row = button.closest("li")!;
      expect(within(row).getByText(`${task.path}/content`)).toBeVisible();
      expect(
        within(row).getByText("This folder is missing or cannot be browsed in Workspace."),
      ).not.toBeVisible();
      expect(row.querySelector("p")).toHaveTextContent(`${task.path}/content`);
      expect(row.querySelector("p")).not.toHaveTextContent(/missing|Unavailable|Error:/);
      const trigger = button.parentElement!;
      expect(trigger).toHaveAttribute("tabindex", "0");
      expect(trigger).toHaveAccessibleDescription(
        "This folder is missing or cannot be browsed in Workspace.",
      );
      fireEvent.mouseEnter(trigger);
      expect(screen.getByRole("tooltip")).toHaveTextContent(
        "This folder is missing or cannot be browsed in Workspace.",
      );
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      fireEvent.mouseLeave(trigger);
      act(() => trigger.focus());
      expect(screen.getByRole("tooltip")).toBeVisible();
      fireEvent.scroll(window);
      fireEvent.resize(window);
      expect(screen.getByRole("tooltip")).toBeVisible();
      fireEvent.keyDown(trigger, { key: "Enter" });
      fireEvent.click(trigger);
      fireEvent.click(button);
      expect(button).toBeDisabled();
      expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      fireEvent.keyDown(trigger, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      expect(button).toHaveAccessibleDescription(/missing or cannot be browsed/);
    });

    it("uses exact compact headings with full distinct identity and calm Git explanations", async () => {
      const view = setup(mode);
      const headings = () => view.resources().getAllByText("Worktree", { selector: "strong" });
      await waitFor(() => expect(headings()).toHaveLength(2));
      for (const heading of headings()) {
        expect(heading.textContent).toBe("Worktree");
        const trigger = heading.parentElement!;
        expect(trigger).toHaveAccessibleName(/^Worktree details:/);
        act(() => trigger.focus());
        expect(screen.getByRole("tooltip")).toHaveTextContent(/Repository: (app|other)/);
        expect(screen.getByRole("tooltip")).toHaveTextContent("Branch: task");
        expect(screen.getByRole("tooltip")).toHaveTextContent(/Checkout:/);
        fireEvent.keyDown(trigger, { key: "Escape" });
        act(() => trigger.blur());
      }
      const buttons = view.resources().getAllByRole("button", { name: /^Open .*in Git view/ });
      expect(new Set(buttons.map((button) => button.getAttribute("aria-label"))).size).toBe(2);
      for (const button of buttons) {
        await waitFor(() =>
          expect(button).toHaveAccessibleDescription("No changes for this checkout in Git view."),
        );
        expect(button).toBeDisabled();
        act(() => button.parentElement!.focus());
        expect(screen.getByRole("tooltip")).toHaveTextContent(
          "No changes for this checkout in Git view.",
        );
        fireEvent.click(button.parentElement!);
        expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
        act(() => button.parentElement!.blur());
      }
    });

    it("does not retain a tooltip or its identity after the displayed task changes", async () => {
      const view = setup(mode);
      const button = () => view.resources().getByRole("button", { name: /^Reveal Legacy content/ });
      await waitFor(() => expect(button()).toBeEnabled());
      act(() => button().focus());
      expect(screen.getByRole("tooltip")).toBeVisible();
      view.rerender(
        view.content(
          makeTaskSummary({ id: "T0002", path: "/ws/epics/E0001-test/T0002-next", kanban: null }),
        ),
      );
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      const heading = view.resources().getByText("Worktree", { selector: "strong" });
      act(() => heading.parentElement!.focus());
      expect(screen.getByRole("tooltip")).toHaveTextContent("Repository: not recorded");
      expect(screen.getByRole("tooltip")).toHaveTextContent("Branch: not recorded or uncertain");
      expect(screen.getByRole("tooltip")).not.toHaveTextContent(checkout.path);
    });

    it("shows loading only in linked hints and dismisses pointer tooltips on Escape", async () => {
      let finish!: (catalog: sourceService.SourceCheckout[]) => void;
      vi.mocked(sourceService.readSourceCatalog).mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = setup(mode);
      const button = view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      expect(button).toHaveAccessibleDescription("Loading admitted source catalog…");
      expect(
        view
          .resources()
          .getAllByText("Loading admitted source catalog…")
          .every((node) => node.hidden),
      ).toBe(true);
      fireEvent.mouseEnter(button.parentElement!);
      expect(screen.getByRole("tooltip")).toHaveTextContent("Loading admitted source catalog…");
      fireEvent.keyDown(document, { key: "Escape" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      await act(async () => finish([checkout, primary, other]));
    });

    it("reveals only the exact dirty worktree, repeats after collapse, and preserves populated context", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), dirty(other)]);
      const view = setup(mode);
      const button = () =>
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
      await waitFor(() => expect(button()).toBeEnabled());
      expect(within(button().closest("li")!).getAllByRole("button")).toEqual([
        button(),
        view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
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
      const before = view.store.getState();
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
      expect(view.store.getState().uiPrefs).toMatchObject({
        sidebarView: "diff",
        sidebarHidden: false,
        activeCockpitRailPanel: "details",
      });
      fireEvent.click(target);
      expect(target).toHaveAttribute("aria-expanded", "false");
      act(() => view.store.dispatch(allReposGitStatusRefreshed([dirty(), dirty(other)])));
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(target).toHaveAttribute("aria-expanded", "false");
      fireEvent.click(button());
      expect(target).toHaveAttribute("aria-expanded", "true");
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      const after = view.store.getState();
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

    it("derives accessible dirty/clean/removal/failure availability without extra directory IO or background navigation", async () => {
      const view = setup(mode);
      const button = () =>
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
        ).toBeEnabled(),
      );
      expect(button()).toBeDisabled();
      expect(button()).toHaveAccessibleDescription("No changes for this checkout in Git view.");
      const reads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      act(() => view.store.dispatch(allReposGitStatusRefreshed([dirty(), resourceGit(other)])));
      expect(button()).toBeEnabled();
      act(() =>
        view.store.dispatch(allReposGitStatusRefreshed([resourceGit(checkout), dirty(other)])),
      );
      expect(button()).toBeDisabled();
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(reads);
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      act(() => view.store.dispatch(allReposGitStatusLoadFailed("Inventory denied")));
      expect(button()).toBeDisabled();
      expect(button()).toHaveAccessibleDescription("Inventory denied");
      act(() => view.store.dispatch(allReposGitStatusRefreshed([dirty(other)])));
      expect(button()).toBeDisabled();
      expect(button()).toHaveAccessibleDescription(/No admitted worktree/);
    });

    it("rejects duplicate changed roots and does not substitute a same-name checkout", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), dirty(), dirty(other)]);
      const view = setup(mode);
      const button = () =>
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
      await waitFor(() =>
        expect(button()).toHaveAccessibleDescription(
          "Conflicting Git view entries for this checkout.",
        ),
      );
      expect(button()).toBeDisabled();
      fireEvent.click(button());
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
    });

    it("rechecks current membership at click time before a stale enabled DOM button can navigate", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), dirty(other)]);
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ }),
        ).toBeEnabled(),
      );
      const button = view
        .resources()
        .getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
      act(() => {
        view.store.dispatch(allReposGitStatusRefreshed([resourceGit(checkout), dirty(other)]));
        fireEvent.click(button);
      });
      expect(view.store.getState().uiPrefs.gitRepositoryReveal).toBeNull();
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      expect(scrollIntoView).not.toHaveBeenCalled();
    });

    it("does not revive a removed, superseded, foreign-workspace or obsolete-task request", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), dirty(other)]);
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ }),
        ).toBeEnabled(),
      );
      const request = { workspaceRoot: "/ws", taskPath: task.path, repoRoot: checkout.path };
      act(() => {
        view.store.dispatch(gitRepositoryRevealed(request));
        view.store.dispatch(allReposGitStatusRefreshed([dirty(other)]));
      });
      expect(scrollIntoView).not.toHaveBeenCalled();
      act(() => view.store.dispatch(allReposGitStatusRefreshed([dirty(), dirty(other)])));
      expect(scrollIntoView).not.toHaveBeenCalled();
      act(() => {
        view.store.dispatch(gitRepositoryRevealed(request));
        view.store.dispatch(sidebarViewChanged("tasks"));
      });
      expect(scrollIntoView).not.toHaveBeenCalled();
      act(() =>
        view.store.dispatch(gitRepositoryRevealed({ ...request, workspaceRoot: "/foreign" })),
      );
      expect(scrollIntoView).not.toHaveBeenCalled();
      const next = makeTaskSummary({
        id: "T0002",
        path: "/ws/epics/E0001-test/T0002-next",
        kanban: null,
      });
      act(() => {
        view.store.dispatch(gitRepositoryRevealed(request));
        view.rerender(view.content(next));
      });
      expect(scrollIntoView).not.toHaveBeenCalled();
      expect(view.store.getState().uiPrefs.gitRepositoryReveal).toBeNull();
      act(() =>
        view.store.dispatch(workspaceLoaded({ ...summary, root: "/replacement", epics: [] })),
      );
      expect(view.resources().getByRole("button", { name: /^Open .*in Git view/ })).toBeDisabled();
    });

    it("keeps Git reveal usable during a pending tree reveal and supersedes that delayed navigation", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty()]);
      const view = setup(mode);
      const button = () =>
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
      await waitFor(() => expect(button()).toBeEnabled());
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }));
      await waitFor(() => expect(view.resources().getByText("Revealing…")).toBeVisible());
      const reveal = view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      expect(reveal).toBeDisabled();
      expect(within(button().closest("li")!).getAllByRole("button")).toEqual([button(), reveal]);
      expect(button()).toBeEnabled();
      fireEvent.click(button());
      await act(async () => finish([]));
      expect(view.store.getState().uiPrefs.sidebarView).toBe("diff");
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
    });

    it("does not navigate on read; reveals each resource kind with visible contents and preserves displayed context", async () => {
      const view = setup(mode);
      const state = view.store.getState();
      const context = {
        tabs: state.tabs,
        selection: state.selection,
        sessions: state.sessions,
        harness: state.harness,
        panel: state.uiPrefs.activeCockpitRailPanel,
      };
      const worktreeButton = () =>
        view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      await waitFor(() => expect(worktreeButton()).toBeEnabled());
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(
        view.resources().getByRole("button", { name: /^Reveal other · Worktree/ }),
      ).toBeEnabled();
      expect(
        view.resources().getByRole("button", { name: /^Reveal other · Primary clone/ }),
      ).toBeDisabled();
      for (const [label, target] of [
        [/^Reveal app · Worktree/, checkout.path],
        [/^Reveal app · Primary clone/, primary.path],
      ] as const) {
        fireEvent.click(view.resources().getByRole("button", { name: label }));
        await waitFor(() => expect(view.store.getState().sourceBrowser.selected).toBe(target));
        expect(view.store.getState().uiPrefs).toMatchObject({
          sidebarHidden: false,
          sidebarView: "project",
          filesSubtab: "sources",
        });
        const pane = screen.getByRole("tabpanel", { name: "Sources" });
        expect(within(pane).getAllByText("source child").length).toBeGreaterThan(0);
        expect(view.store.getState().sourceBrowser.expanded).toContain(target);
      }
      fireEvent.click(view.resources().getByRole("button", { name: /^Reveal Scratch/ }));
      await waitFor(() =>
        expect(view.store.getState().workspace.projectSelectedPath).toBe(scratch),
      );
      expect(view.store.getState().sourceBrowser.expanded).not.toContain("pivan:sources");
      expect(view.store.getState().uiPrefs.filesSubtab).toBe("workspace");
      expect(
        within(screen.getByRole("tabpanel", { name: "Workspace" })).getByText("smoke.log"),
      ).toBeVisible();
      const after = view.store.getState();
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
      await waitFor(() => expect(view.store.getState().git.inventory.phase).toBe("ready"));
      act(() => {
        view.store.dispatch(gitDiffPathSelected(`${other.path}/change.txt`));
        view.store.dispatch(gitDiffTabOpened({ path: `${other.path}/change.txt` }));
        view.store.dispatch(cockpitRailPanelSet("details"));
      });
      const before = view.store.getState();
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
        await waitFor(() => expect(view.store.getState().workspace.projectSelectedPath).toBe(path));
        expect(view.store.getState().workspace.expandedPaths).toContain(path);
        expect(view.store.getState().uiPrefs).toMatchObject({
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
      const after = view.store.getState();
      for (const key of ["tabs", "selection", "sessions", "harness", "git"] as const)
        expect(after[key]).toEqual(before[key]);
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
      expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      expect(workspaceService.createWorkspaceFile).not.toHaveBeenCalled();
    });
    it("keeps local availability independent of absent repository records and an unsettled catalog", async () => {
      let finish!: (catalog: sourceService.SourceCheckout[]) => void;
      vi.mocked(sourceService.readSourceCatalog).mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = setup(mode, { ...task, kanban: null });
      expect(
        view.resources().getByRole("button", { name: "Reveal Worktree in Sources" }),
      ).toBeDisabled();
      for (const role of ["Scratch", "Artifacts", "Legacy content"])
        await waitFor(() =>
          expect(
            view
              .resources()
              .getByRole("button", { name: new RegExp(`^Reveal ${role} in Workspace`) }),
          ).toBeEnabled(),
        );
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      expect(view.resources().getByRole("button", { name: "Refresh resources" })).toBeEnabled();
      await act(async () => finish([]));
    });
    it("does not hold local rows behind a pending source checkout read", async () => {
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal Artifacts in Workspace/ }),
        ).toBeEnabled(),
      );
      expect(
        view.resources().getByRole("button", { name: /^Reveal app · Primary clone/ }),
      ).toBeDisabled();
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
        expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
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
          await waitFor(() =>
            expect(
              view.resources().getByRole("button", { name: "Refresh resources" }),
            ).toBeEnabled(),
          );
          fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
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
        expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
        expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
        failure = null;
        await refresh();
        await waitFor(() => expect(button()).toBeEnabled());
        expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      },
    );
    it.each(["task", "workspace", "intent"])(
      "rejects pending local reveal after %s changes",
      async (change) => {
        const view = setup(mode);
        const button = () =>
          view.resources().getByRole("button", { name: /^Reveal Legacy content in Workspace/ });
        await waitFor(() => expect(button()).toBeEnabled());
        let finish!: (entries: FileTreeEntry[]) => void;
        vi.mocked(workspaceService.readWorkspaceDirectory).mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve;
          }),
        );
        fireEvent.click(button());
        await waitFor(() => expect(view.resources().getByText("Revealing…")).toBeVisible());
        if (change === "task")
          view.rerender(
            view.content(
              makeTaskSummary({
                id: "T0002",
                path: "/ws/epics/E0001-test/T0002-next",
                kanban: null,
              }),
            ),
          );
        if (change === "workspace")
          act(() =>
            view.store.dispatch(workspaceLoaded({ ...summary, root: "/other", epics: [] })),
          );
        if (change === "intent") act(() => view.store.dispatch(sidebarViewChanged("tasks")));
        await act(async () => finish(listings["/ws"]));
        expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
        expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      },
    );
    it("retains exact rows and controls through delayed unchanged refresh without a second inspection sweep", async () => {
      const view = setup(mode);
      const reveal = () => view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      await waitFor(() => expect(reveal()).toBeEnabled());
      const button = reveal();
      const row = button.closest("li")!;
      const details = within(row).getByRole("group", { name: /^Worktree details/ });
      act(() => details.focus());
      const localReads = vi.mocked(workspaceService.readWorkspaceDirectory).mock.calls.length;
      const sourceReads = vi.mocked(sourceService.readSourceDirectory).mock.calls.length;
      let finish!: (catalog: sourceService.SourceCheckout[]) => void;
      vi.mocked(sourceService.readSourceCatalog).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
      act(() => view.store.dispatch(gitInventoryLoadStarted()));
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
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(view.onOpenArtifact).not.toHaveBeenCalled();
    });

    it("reuses unchanged targets across repeated catalog/Git cycles and PR/CI-only metadata", async () => {
      const view = setup(mode);
      const button = () => view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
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
        let finish!: (catalog: sourceService.SourceCheckout[]) => void;
        vi.mocked(sourceService.readSourceCatalog).mockReturnValueOnce(
          new Promise((resolve) => {
            finish = resolve;
          }),
        );
        act(() => {
          void view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
          view.store.dispatch(gitInventoryLoadStarted());
        });
        expect(button()).toBe(original);
        expect(button()).toBeEnabled();
        expect(
          view.resources().getByRole("button", { name: /^Reveal Legacy content/ }),
        ).toBeEnabled();
        await act(async () => finish([checkout, primary, other]));
        act(() => view.store.dispatch(allReposGitStatusRefreshed([dirty(), resourceGit(other)])));
        await waitFor(() => expect(original).toBeEnabled());
      }
      expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(sourceReads);
      expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledTimes(localReads);
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
    });

    it("performs Git and freshly validated Reveal while catalog, inventory and shallow replacements are pending", async () => {
      vi.mocked(gitService.listAllGitChanges).mockResolvedValue([dirty(), resourceGit(other)]);
      const view = setup(mode);
      const reveal = () => view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      const git = () =>
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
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
      fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
      try {
        expect(reveal()).toBe(original);
        expect(reveal()).toBeEnabled();
        expect(git()).toBeEnabled();
        fireEvent.click(git());
        expect(view.store.getState().uiPrefs.gitRepositoryReveal?.repoRoot).toBe(checkout.path);
        fireEvent.click(reveal());
        await waitFor(() =>
          expect(view.store.getState().sourceBrowser.selected).toBe(checkout.path),
        );
        expect(view.store.getState().uiPrefs.filesSubtab).toBe("sources");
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
        const reveal = () =>
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
        const git = () =>
          view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
        const refresh = () =>
          fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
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
          expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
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
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal Legacy content/ }),
        ).toBeEnabled(),
      );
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
      act(() => view.store.dispatch(workspaceLoaded(resourceSummary([task, next]))));
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockImplementation(async (path) => {
        if (path === checkout.path)
          return new Promise((resolve) => {
            finish = resolve;
          });
        return [];
      });
      view.rerender(view.content(next));
      const reveal = view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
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
      const button = () => view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      const git = () =>
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ });
      await waitFor(() => expect(git()).toBeEnabled());
      const original = button();
      const row = original.closest("li")!;
      let fail!: (error: Error) => void;
      vi.mocked(sourceService.readSourceCatalog).mockReturnValueOnce(
        new Promise((_, reject) => {
          fail = reject;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
      await act(async () => fail(new Error("Catalog denied")));
      expect(button()).toBe(original);
      expect(within(row).getByText(checkout.path)).toBeVisible();
      expect(original).toHaveAccessibleDescription(/Catalog denied/);
      expect(git()).toBeDisabled();
      fireEvent.click(git());
      expect(view.store.getState().uiPrefs.sidebarHidden).toBe(true);
      fireEvent.click(view.resources().getByRole("button", { name: "Refresh resources" }));
      await waitFor(() => expect(git()).toBeEnabled());
      act(() => view.store.dispatch(allReposGitStatusLoadFailed("Inventory denied")));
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
      act(() => view.store.dispatch(allReposGitStatusRefreshed([dirty(), resourceGit(other)])));
      await waitFor(() => expect(git()).toBeEnabled());
      vi.mocked(sourceService.readSourceCatalog).mockResolvedValueOnce([]);
      await act(async () => {
        await view.store.dispatch(loadSourceDirectory({ path: "pivan:sources" }));
      });
      expect(button()).toBeDisabled();
      expect(view.resources().queryByText(checkout.path)).not.toBeInTheDocument();
      expect(
        view.resources().getByRole("button", { name: /^Reveal Legacy content/ }),
      ).toBeEnabled();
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
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
    });

    it("keeps directory IO bounded across unrelated dirty Git facts", async () => {
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
        ).toBeEnabled(),
      );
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
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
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
      expect(
        view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
      ).toBeDisabled();
      expect(
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ }),
      ).toBeDisabled();
      expect(sourceService.readSourceDirectory).not.toHaveBeenCalled();
    });
    it("rejects obsolete shallow availability results after a workspace switch", async () => {
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(workspaceService.readWorkspaceDirectory).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const view = setup(mode);
      await vi.waitFor(() =>
        expect(workspaceService.readWorkspaceDirectory).toHaveBeenCalledWith(scratch),
      );
      act(() => view.store.dispatch(workspaceLoaded({ ...summary, root: "/other", epics: [] })));
      await act(async () => finish([]));
      expect(view.resources().getByRole("button", { name: /^Reveal Scratch/ })).toBeDisabled();
      expect(
        view.resources().getByRole("button", { name: /^Reveal Scratch/ }),
      ).toHaveAccessibleDescription("Canonical task scratch identity unavailable.");
      expect(
        view.resources().getByText("Canonical task scratch identity unavailable."),
      ).not.toBeVisible();
      expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
    });
    it("shows shallow read failures and missing scratch disabled without creation/fallback", async () => {
      vi.mocked(sourceService.readSourceDirectory).mockRejectedValue(new Error("Checkout removed"));
      vi.mocked(workspaceService.readWorkspaceDirectory).mockRejectedValue(
        new Error("Scratch expired"),
      );
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal Scratch/ }),
        ).toHaveAccessibleDescription(/Scratch expired/),
      );
      expect(view.resources().getByRole("button", { name: /^Reveal Scratch/ })).toBeDisabled();
      expect(
        view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
      ).toBeDisabled();
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(view.store.getState().workspace.projectSelectedPath).toBeNull();
      expect(
        view.resources().getByRole("button", { name: /^Open app · Worktree.*in Git view/ }),
      ).toBeDisabled();
      expect(workspaceService.createWorkspaceDirectory).not.toHaveBeenCalled();
      expect(workspaceService.createWorkspaceFile).not.toHaveBeenCalled();
      expect(sourceService.createSourceEntry).not.toHaveBeenCalled();
    });
    it("retains a meaningful reveal error after deletion between display and click", async () => {
      const view = setup(mode);
      const button = () => view.resources().getByRole("button", { name: /^Reveal app · Worktree/ });
      await waitFor(() => expect(button()).toBeEnabled());
      vi.mocked(sourceService.readSourceDirectory).mockRejectedValueOnce(new Error("Path deleted"));
      fireEvent.click(button());
      await waitFor(() =>
        expect(view.resources().getByRole("status")).toHaveTextContent(
          /Reveal failed.*Path deleted/,
        ),
      );
      expect(button()).toBeDisabled();
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
    });
    it("aborts an old task's pending reveal when the displayed task switches", async () => {
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
        ).toBeEnabled(),
      );
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }));
      await waitFor(() => expect(view.resources().getByText("Revealing…")).toBeVisible());
      await vi.waitFor(() => expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(4));
      const next = makeTaskSummary({
        id: "T0002",
        path: "/ws/epics/E0001-test/T0002-next",
        kanban: null,
      });
      view.rerender(view.content(next));
      await act(async () => finish([]));
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
      expect(
        view.resources().getByRole("button", { name: "Reveal Worktree in Sources" }),
      ).toHaveAccessibleDescription("No task repository metadata recorded.");
      expect(
        view
          .resources()
          .getAllByText("No task repository metadata recorded.")
          .every((node) => node.hidden),
      ).toBe(true);
    });
    it("a newer explicit sidebar gesture cancels pending reveal rather than switching back", async () => {
      const view = setup(mode);
      await waitFor(() =>
        expect(
          view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }),
        ).toBeEnabled(),
      );
      let finish!: (entries: FileTreeEntry[]) => void;
      vi.mocked(sourceService.readSourceDirectory).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      fireEvent.click(view.resources().getByRole("button", { name: /^Reveal app · Worktree/ }));
      await vi.waitFor(() => expect(sourceService.readSourceDirectory).toHaveBeenCalledTimes(4));
      act(() => view.store.dispatch(sidebarViewChanged("tasks")));
      await act(async () => finish([]));
      await waitFor(() =>
        expect(view.resources().getByRole("status")).toHaveTextContent(/Browsing intent changed/),
      );
      expect(view.store.getState().uiPrefs.sidebarView).toBe("tasks");
      expect(view.store.getState().sourceBrowser.selected).toBeNull();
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
    const revealA = () =>
      view.resources().getByRole("button", { name: /^Reveal app · Worktree · task\/allocation-a/ });
    const revealB = () =>
      view.resources().getByRole("button", { name: /^Reveal app · Worktree · task\/allocation-b/ });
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
    // Visible (not hover-only) branch distinction on each card.
    expect(within(cardA).getByText("task/allocation-a")).toBeVisible();
    expect(within(cardB).getByText("task/allocation-b")).toBeVisible();
    const gitButtons = view.resources().getAllByRole("button", { name: /^Open .*in Git view/ });
    expect(gitButtons).toHaveLength(2);
    await waitFor(() => gitButtons.forEach((button) => expect(button).toBeEnabled()));
    fireEvent.click(within(cardB).getByRole("button", { name: /in Git view/ }));
    expect(view.store.getState().uiPrefs.gitRepositoryReveal).toMatchObject({
      repoRoot: allocB.path,
    });
    fireEvent.click(within(cardA).getByRole("button", { name: /in Git view/ }));
    expect(view.store.getState().uiPrefs.gitRepositoryReveal).toMatchObject({
      repoRoot: allocA.path,
    });
    expect(errors.mock.calls.some((call) => String(call[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });

  it("keeps the valid allocation usable and never rebinds a missing sibling", async () => {
    vi.mocked(sourceService.readSourceCatalog).mockResolvedValue([primary, allocA]);
    vi.mocked(gitService.listAllGitChanges).mockResolvedValue([gitA(1)]);
    const view = setupAllocations();
    const revealA = () =>
      view.resources().getByRole("button", { name: /^Reveal app · Worktree · task\/allocation-a/ });
    await waitFor(() => expect(revealA()).toBeEnabled());
    const revealB = view
      .resources()
      .getByRole("button", { name: /^Reveal app · Worktree · task\/allocation-b in Sources$/ });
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
    // Reordered metadata keeps each DOM record bound to its own allocation.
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
